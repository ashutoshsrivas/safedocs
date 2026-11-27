import { Context, Contract, Info, Returns, Transaction } from 'fabric-contract-api';

import { ContractError, forbidden, invalid, notFound } from './errors';
import { stableStringify, toBytes } from './stable-json';
import {
  DocumentRecord,
  HistoryEntry,
  IssueRequest,
  PingResult,
  QueryResult,
} from './types';
import {
  MAX_BATCH_SIZE,
  assertDocumentId,
  assertSha256,
  assertText,
  parseIssueRequest,
  parseJsonArgument,
} from './validation';

const DOCUMENT_KEY = 'document';
const HASH_INDEX = 'hash';
const SUBJECT_INDEX = 'subject~doc';
const ISSUER_ROLE_ATTRIBUTE = 'safedocs.role';
const ISSUER_ROLE_VALUE = 'issuer';
const DEFAULT_ISSUER_MSPS = 'GraphicEraMSP';

const EVENT_ISSUED = 'DocumentsIssued';
const EVENT_REVOKED = 'DocumentRevoked';

@Info({
  title: 'SafeDocs DocumentContract',
  description: 'Tamper-evident registry of academic documents (marksheets, degrees) issued by Graphic Era',
})
export class DocumentContract extends Contract {
  constructor() {
    super('DocumentContract');
  }

  // ---------------------------------------------------------------------------
  // Submit transactions
  // ---------------------------------------------------------------------------

  /** Anchors a single document. Returns the stored record. */
  @Transaction()
  @Returns('string')
  public async IssueDocument(ctx: Context, recordJson: string): Promise<string> {
    this.assertCanIssue(ctx);
    const request = parseIssueRequest(parseJsonArgument(recordJson, 'recordJson'));
    const [record] = await this.issueAll(ctx, [request]);
    ctx.stub.setEvent(EVENT_ISSUED, toBytes({ ids: [record.id] }));
    return stableStringify(record);
  }

  /**
   * Anchors up to MAX_BATCH_SIZE documents atomically: if any record is invalid
   * or conflicts with the ledger, the whole transaction fails and nothing is
   * written.
   */
  @Transaction()
  @Returns('string')
  public async IssueDocuments(ctx: Context, recordsJson: string): Promise<string> {
    this.assertCanIssue(ctx);
    const parsed = parseJsonArgument(recordsJson, 'recordsJson');
    if (!Array.isArray(parsed)) {
      throw invalid('recordsJson must be a JSON array');
    }
    if (parsed.length === 0 || parsed.length > MAX_BATCH_SIZE) {
      throw invalid(`a batch must contain between 1 and ${MAX_BATCH_SIZE} records`);
    }
    const requests = parsed.map((item, index) => parseIssueRequest(item, index));

    // Ledger reads never observe this transaction's own writes, so duplicates
    // inside the batch must be detected in memory.
    const ids = new Set<string>();
    const hashes = new Set<string>();
    requests.forEach((request, index) => {
      if (ids.has(request.id)) {
        throw invalid(`duplicate id ${request.id} in batch (record ${index})`);
      }
      if (hashes.has(request.fileHash)) {
        throw invalid(`duplicate fileHash ${request.fileHash} in batch (record ${index})`);
      }
      ids.add(request.id);
      hashes.add(request.fileHash);
    });

    const records = await this.issueAll(ctx, requests);
    ctx.stub.setEvent(EVENT_ISSUED, toBytes({ ids: records.map((record) => record.id) }));
    return stableStringify(records);
  }

  /** Marks a document as revoked. The original issue entry stays in history. */
  @Transaction()
  @Returns('string')
  public async RevokeDocument(ctx: Context, id: string, reason: string, revokedBy: string): Promise<string> {
    this.assertCanIssue(ctx);
    const documentId = assertDocumentId(id);
    const cleanReason = assertText(reason, 'reason', 3, 500);
    const actor = assertText(revokedBy, 'revokedBy', 1, 128);

    const record = await this.readRecord(ctx, documentId);
    if (!record) {
      throw notFound(`document ${documentId} does not exist`);
    }
    if (record.status === 'REVOKED') {
      throw new ContractError('ALREADY_REVOKED', `document ${documentId} was revoked at ${record.revocation?.revokedAt ?? 'unknown time'}`);
    }

    const updated: DocumentRecord = {
      ...record,
      status: 'REVOKED',
      revocation: {
        reason: cleanReason,
        revokedBy: actor,
        revokedAt: this.txTimestamp(ctx),
        txId: ctx.stub.getTxID(),
      },
    };
    await ctx.stub.putState(this.documentKey(ctx, documentId), toBytes(updated));
    ctx.stub.setEvent(EVENT_REVOKED, toBytes({ id: documentId, reason: cleanReason }));
    return stableStringify(updated);
  }

  // ---------------------------------------------------------------------------
  // Evaluate (read-only) transactions
  // ---------------------------------------------------------------------------

  @Transaction(false)
  @Returns('string')
  public async QueryDocument(ctx: Context, id: string): Promise<string> {
    const record = await this.readRecord(ctx, assertDocumentId(id));
    return stableStringify(this.toQueryResult(record));
  }

  @Transaction(false)
  @Returns('string')
  public async QueryByHash(ctx: Context, fileHash: string): Promise<string> {
    const hash = assertSha256(fileHash, 'fileHash');
    const id = await this.lookupHash(ctx, hash);
    const record = id ? await this.readRecord(ctx, id) : null;
    return stableStringify(this.toQueryResult(record));
  }

  @Transaction(false)
  @Returns('string')
  public async QueryBySubject(ctx: Context, subjectRef: string): Promise<string> {
    const subject = assertSha256(subjectRef, 'subjectRef');
    const iterator = await ctx.stub.getStateByPartialCompositeKey(SUBJECT_INDEX, [subject]);
    const records: DocumentRecord[] = [];
    try {
      let result = await iterator.next();
      while (!result.done) {
        const { attributes } = ctx.stub.splitCompositeKey(result.value.key);
        const documentId = attributes[1];
        if (documentId) {
          const record = await this.readRecord(ctx, documentId);
          if (record) {
            records.push(record);
          }
        }
        result = await iterator.next();
      }
    } finally {
      await iterator.close();
    }
    records.sort((a, b) => (a.issuedAt === b.issuedAt ? a.id.localeCompare(b.id) : a.issuedAt.localeCompare(b.issuedAt)));
    return stableStringify(records);
  }

  @Transaction(false)
  @Returns('string')
  public async GetDocumentHistory(ctx: Context, id: string): Promise<string> {
    const documentId = assertDocumentId(id);
    const iterator = await ctx.stub.getHistoryForKey(this.documentKey(ctx, documentId));
    const entries: Array<HistoryEntry & { sortKey: bigint; position: number }> = [];
    try {
      let position = 0;
      let result = await iterator.next();
      while (!result.done) {
        const modification = result.value;
        const { iso, sortKey } = this.historyTimestamp(modification.timestamp);
        entries.push({
          txId: modification.txId,
          timestamp: iso,
          isDelete: Boolean(modification.isDelete),
          record: modification.isDelete ? null : this.decodeRecord(modification.value),
          sortKey,
          position,
        });
        position += 1;
        result = await iterator.next();
      }
    } finally {
      await iterator.close();
    }
    // Fabric 2.x returns history newest-first; normalise to oldest-first and
    // break timestamp ties using the reverse of the returned order.
    entries.sort((a, b) => {
      if (a.sortKey !== b.sortKey) {
        return a.sortKey < b.sortKey ? -1 : 1;
      }
      return b.position - a.position;
    });
    return stableStringify(entries.map(({ txId, timestamp, isDelete, record }) => ({ txId, timestamp, isDelete, record })));
  }

  /** Lightweight identity/permission probe used by health checks. */
  @Transaction(false)
  @Returns('string')
  public async Ping(ctx: Context): Promise<string> {
    const result: PingResult = {
      mspId: ctx.clientIdentity.getMSPID(),
      clientId: ctx.clientIdentity.getID(),
      txTimestamp: this.txTimestamp(ctx),
      canIssue: this.canIssue(ctx),
    };
    return stableStringify(result);
  }

  // ---------------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------------

  private async issueAll(ctx: Context, requests: IssueRequest[]): Promise<DocumentRecord[]> {
    const issuedAt = this.txTimestamp(ctx);
    const txId = ctx.stub.getTxID();
    const issuer = {
      mspId: ctx.clientIdentity.getMSPID(),
      clientId: ctx.clientIdentity.getID(),
    };

    // Validate everything against the ledger before writing anything.
    for (const request of requests) {
      if (await this.readRecord(ctx, request.id)) {
        throw new ContractError('DOCUMENT_EXISTS', `document ${request.id} already exists`);
      }
      const existing = await this.lookupHash(ctx, request.fileHash);
      if (existing) {
        throw new ContractError('HASH_EXISTS', `fileHash ${request.fileHash} is already registered as ${existing}`);
      }
      if (request.supersedes !== null && !(await this.readRecord(ctx, request.supersedes))) {
        throw notFound(`superseded document ${request.supersedes} does not exist`);
      }
    }

    const records: DocumentRecord[] = [];
    for (const request of requests) {
      const record: DocumentRecord = {
        schemaVersion: 1,
        id: request.id,
        fileHash: request.fileHash,
        hashAlgorithm: 'SHA-256',
        metadataHash: request.metadataHash,
        kind: request.kind,
        source: request.source,
        subjectRef: request.subjectRef,
        batchId: request.batchId,
        templateId: request.templateId,
        supersedes: request.supersedes,
        status: 'ACTIVE',
        issuer,
        issuedBy: request.issuedBy,
        issuedAt,
        issueTxId: txId,
        revocation: null,
      };
      await ctx.stub.putState(this.documentKey(ctx, record.id), toBytes(record));
      await ctx.stub.putState(ctx.stub.createCompositeKey(HASH_INDEX, [record.fileHash]), Buffer.from(record.id, 'utf8'));
      await ctx.stub.putState(ctx.stub.createCompositeKey(SUBJECT_INDEX, [record.subjectRef, record.id]), Buffer.from([0]));
      records.push(record);
    }
    return records;
  }

  private assertCanIssue(ctx: Context): void {
    const mspId = ctx.clientIdentity.getMSPID();
    if (!this.allowedIssuerMsps().includes(mspId)) {
      throw forbidden(`organisation ${mspId} is not allowed to issue or revoke documents`);
    }
    if (!ctx.clientIdentity.assertAttributeValue(ISSUER_ROLE_ATTRIBUTE, ISSUER_ROLE_VALUE)) {
      throw forbidden(`identity lacks attribute ${ISSUER_ROLE_ATTRIBUTE}=${ISSUER_ROLE_VALUE}`);
    }
  }

  private canIssue(ctx: Context): boolean {
    try {
      this.assertCanIssue(ctx);
      return true;
    } catch {
      return false;
    }
  }

  private allowedIssuerMsps(): string[] {
    return (process.env.SAFEDOCS_ISSUER_MSPS ?? DEFAULT_ISSUER_MSPS)
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
  }

  private documentKey(ctx: Context, id: string): string {
    return ctx.stub.createCompositeKey(DOCUMENT_KEY, [id]);
  }

  private async readRecord(ctx: Context, id: string): Promise<DocumentRecord | null> {
    const data = await ctx.stub.getState(this.documentKey(ctx, id));
    if (!data || data.length === 0) {
      return null;
    }
    return this.decodeRecord(data);
  }

  private async lookupHash(ctx: Context, fileHash: string): Promise<string | null> {
    const data = await ctx.stub.getState(ctx.stub.createCompositeKey(HASH_INDEX, [fileHash]));
    if (!data || data.length === 0) {
      return null;
    }
    return Buffer.from(data).toString('utf8');
  }

  private decodeRecord(data: Uint8Array): DocumentRecord | null {
    if (!data || data.length === 0) {
      return null;
    }
    return JSON.parse(Buffer.from(data).toString('utf8')) as DocumentRecord;
  }

  private toQueryResult(record: DocumentRecord | null): QueryResult {
    return record ? { found: true, record } : { found: false };
  }

  private txTimestamp(ctx: Context): string {
    return ctx.stub.getDateTimestamp().toISOString();
  }

  private historyTimestamp(timestamp: unknown): { iso: string; sortKey: bigint } {
    const value = (timestamp ?? {}) as { seconds?: unknown; nanos?: unknown };
    const seconds = toInteger(value.seconds);
    const nanos = toInteger(value.nanos);
    const millis = seconds * 1000 + Math.floor(nanos / 1_000_000);
    return {
      iso: new Date(millis).toISOString(),
      sortKey: BigInt(seconds) * 1_000_000_000n + BigInt(nanos),
    };
  }
}

function toInteger(value: unknown): number {
  if (typeof value === 'number') {
    return Math.trunc(value);
  }
  if (typeof value === 'string' || typeof value === 'bigint') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
  }
  if (value && typeof (value as { toNumber?: unknown }).toNumber === 'function') {
    return Math.trunc((value as { toNumber: () => number }).toNumber());
  }
  return 0;
}
