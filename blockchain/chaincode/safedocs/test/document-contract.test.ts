import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { beforeEach, describe, it } from 'node:test';

import { DocumentContract } from '../src/document-contract';
import { stableStringify } from '../src/stable-json';
import { DocumentRecord, HistoryEntry, QueryResult } from '../src/types';
import { ISSUER, MockLedger, READER } from './mock-context';

const sha = (value: string): string => createHash('sha256').update(value).digest('hex');

function request(n: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `GEU-2026-${String(n).padStart(6, '0')}`,
    fileHash: sha(`file-${n}`),
    metadataHash: sha(`meta-${n}`),
    kind: 'MARKSHEET',
    source: 'GENERATED',
    subjectRef: sha('student-1'),
    batchId: 'batch_1',
    templateId: 'tpl-1',
    issuedBy: 'user-42',
    ...overrides,
  };
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: Error) => {
    assert.ok(error.message.startsWith(`${code}:`), `expected ${code}, got "${error.message}"`);
    return true;
  });
}

describe('DocumentContract', () => {
  let ledger: MockLedger;
  const contract = new DocumentContract();

  beforeEach(() => {
    ledger = new MockLedger();
  });

  it('issues a document and reads it back by id, hash and subject', async () => {
    const issued = JSON.parse(
      await ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1)))),
    ) as DocumentRecord;

    assert.equal(issued.status, 'ACTIVE');
    assert.equal(issued.schemaVersion, 1);
    assert.equal(issued.hashAlgorithm, 'SHA-256');
    assert.equal(issued.issuer.mspId, 'GraphicEraMSP');
    assert.equal(issued.issueTxId, 'tx0001');
    assert.equal(issued.supersedes, null);
    assert.equal(issued.revocation, null);
    assert.match(issued.issuedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.deepEqual(ledger.events.at(-1), { name: 'DocumentsIssued', payload: { ids: [issued.id] } });

    const byId = JSON.parse(await ledger.invoke(READER, (ctx) => contract.QueryDocument(ctx, issued.id))) as QueryResult;
    assert.deepEqual(byId, { found: true, record: issued });

    const byHash = JSON.parse(await ledger.invoke(READER, (ctx) => contract.QueryByHash(ctx, issued.fileHash))) as QueryResult;
    assert.equal(byHash.found, true);

    const bySubject = JSON.parse(
      await ledger.invoke(READER, (ctx) => contract.QueryBySubject(ctx, sha('student-1'))),
    ) as DocumentRecord[];
    assert.deepEqual(bySubject.map((record) => record.id), [issued.id]);
  });

  it('returns found:false for unknown ids and hashes', async () => {
    assert.deepEqual(JSON.parse(await ledger.invoke(READER, (ctx) => contract.QueryDocument(ctx, 'GEU-NOPE-01'))), { found: false });
    assert.deepEqual(JSON.parse(await ledger.invoke(READER, (ctx) => contract.QueryByHash(ctx, sha('x')))), { found: false });
  });

  it('serialises deterministically', async () => {
    const raw = await ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1))));
    assert.equal(raw, stableStringify(JSON.parse(raw)));
    const keys = Object.keys(JSON.parse(raw));
    assert.deepEqual(keys, [...keys].sort());
  });

  it('rejects duplicate ids and duplicate file hashes', async () => {
    await ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1))));
    await expectCode(
      ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1, { fileHash: sha('other') })))),
      'DOCUMENT_EXISTS',
    );
    await expectCode(
      ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(2, { fileHash: sha('file-1') })))),
      'HASH_EXISTS',
    );
  });

  it('validates input strictly', async () => {
    const cases: Array<Record<string, unknown>> = [
      { id: 'bad id' },
      { id: 'geu-lowercase-1' },
      { fileHash: 'ABC' },
      { metadataHash: sha('m').toUpperCase() },
      { subjectRef: 'raw-enrolment-number' },
      { kind: 'PASSPORT' },
      { source: 'SCANNED' },
      { batchId: 'has space' },
      { issuedBy: '' },
      { studentName: 'personal data must not reach the ledger' },
    ];
    for (const overrides of cases) {
      await expectCode(
        ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1, overrides)))),
        'INVALID_ARGUMENT',
      );
    }
    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, '{not json')), 'INVALID_ARGUMENT');
    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, '[]')), 'INVALID_ARGUMENT');
    assert.equal(ledger.size, 0);
  });

  it('requires an existing document for supersedes', async () => {
    await expectCode(
      ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(2, { supersedes: 'GEU-2026-000001' })))),
      'NOT_FOUND',
    );
    await ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1))));
    const second = JSON.parse(
      await ledger.invoke(ISSUER, (ctx) =>
        contract.IssueDocument(ctx, JSON.stringify(request(2, { supersedes: 'GEU-2026-000001' }))),
      ),
    ) as DocumentRecord;
    assert.equal(second.supersedes, 'GEU-2026-000001');
  });

  it('issues batches atomically', async () => {
    const batch = [request(1), request(2), request(3)];
    const records = JSON.parse(
      await ledger.invoke(ISSUER, (ctx) => contract.IssueDocuments(ctx, JSON.stringify(batch))),
    ) as DocumentRecord[];
    assert.equal(records.length, 3);
    assert.ok(records.every((record) => record.issueTxId === records[0].issueTxId));
    assert.deepEqual(ledger.events.at(-1)?.payload, { ids: batch.map((item) => item.id) });

    const sizeAfterFirstBatch = ledger.size;
    // Record 5 collides with an already anchored hash -> nothing from this batch may be written.
    const conflicting = [request(4), request(5, { fileHash: sha('file-2') })];
    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.IssueDocuments(ctx, JSON.stringify(conflicting))), 'HASH_EXISTS');
    assert.equal(ledger.size, sizeAfterFirstBatch);
    assert.deepEqual(JSON.parse(await ledger.invoke(READER, (ctx) => contract.QueryDocument(ctx, request(4).id))), { found: false });
  });

  it('rejects invalid batches', async () => {
    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.IssueDocuments(ctx, '[]')), 'INVALID_ARGUMENT');
    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.IssueDocuments(ctx, JSON.stringify(request(1)))), 'INVALID_ARGUMENT');
    await expectCode(
      ledger.invoke(ISSUER, (ctx) => contract.IssueDocuments(ctx, JSON.stringify([request(1), request(1, { fileHash: sha('z') })]))),
      'INVALID_ARGUMENT',
    );
    await expectCode(
      ledger.invoke(ISSUER, (ctx) => contract.IssueDocuments(ctx, JSON.stringify([request(1), request(2, { fileHash: sha('file-1') })]))),
      'INVALID_ARGUMENT',
    );
    const tooMany = Array.from({ length: 101 }, (_, index) => request(index + 1));
    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.IssueDocuments(ctx, JSON.stringify(tooMany))), 'INVALID_ARGUMENT');
    assert.equal(ledger.size, 0);
  });

  it('forbids callers without the issuer attribute or from other organisations', async () => {
    await expectCode(ledger.invoke(READER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1)))), 'FORBIDDEN');
    await expectCode(
      ledger.invoke({ mspId: 'OtherMSP', attributes: { 'safedocs.role': 'issuer' } }, (ctx) =>
        contract.IssueDocuments(ctx, JSON.stringify([request(1)])),
      ),
      'FORBIDDEN',
    );
    await expectCode(
      ledger.invoke({ mspId: 'GraphicEraMSP', attributes: { 'safedocs.role': 'viewer' } }, (ctx) =>
        contract.RevokeDocument(ctx, 'GEU-2026-000001', 'not allowed', 'x'),
      ),
      'FORBIDDEN',
    );
    assert.equal(ledger.size, 0);

    const ping = JSON.parse(await ledger.invoke(READER, (ctx) => contract.Ping(ctx)));
    assert.equal(ping.canIssue, false);
    assert.equal(ping.mspId, 'GraphicEraMSP');
    const issuerPing = JSON.parse(await ledger.invoke(ISSUER, (ctx) => contract.Ping(ctx)));
    assert.equal(issuerPing.canIssue, true);
  });

  it('honours SAFEDOCS_ISSUER_MSPS', async () => {
    const previous = process.env.SAFEDOCS_ISSUER_MSPS;
    process.env.SAFEDOCS_ISSUER_MSPS = 'GraphicEraMSP, HillMSP';
    try {
      await ledger.invoke({ mspId: 'HillMSP', attributes: { 'safedocs.role': 'issuer' } }, (ctx) =>
        contract.IssueDocument(ctx, JSON.stringify(request(1))),
      );
    } finally {
      if (previous === undefined) {
        delete process.env.SAFEDOCS_ISSUER_MSPS;
      } else {
        process.env.SAFEDOCS_ISSUER_MSPS = previous;
      }
    }
  });

  it('revokes once and keeps full history oldest-first', async () => {
    const id = request(1).id;
    await ledger.invoke(ISSUER, (ctx) => contract.IssueDocument(ctx, JSON.stringify(request(1))));

    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.RevokeDocument(ctx, id, 'no', 'admin')), 'INVALID_ARGUMENT');
    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.RevokeDocument(ctx, 'GEU-2026-999999', 'missing', 'admin')), 'NOT_FOUND');

    const revoked = JSON.parse(
      await ledger.invoke(ISSUER, (ctx) => contract.RevokeDocument(ctx, id, 'Issued with wrong marks', 'admin-1')),
    ) as DocumentRecord;
    assert.equal(revoked.status, 'REVOKED');
    assert.equal(revoked.revocation?.reason, 'Issued with wrong marks');
    assert.equal(revoked.revocation?.revokedBy, 'admin-1');
    assert.equal(revoked.issueTxId, 'tx0001');
    assert.deepEqual(ledger.events.at(-1), { name: 'DocumentRevoked', payload: { id, reason: 'Issued with wrong marks' } });

    await expectCode(ledger.invoke(ISSUER, (ctx) => contract.RevokeDocument(ctx, id, 'again please', 'admin-1')), 'ALREADY_REVOKED');

    const history = JSON.parse(await ledger.invoke(READER, (ctx) => contract.GetDocumentHistory(ctx, id))) as HistoryEntry[];
    assert.equal(history.length, 2);
    assert.deepEqual(Object.keys(history[0]).sort(), ['isDelete', 'record', 'timestamp', 'txId']);
    assert.equal(history[0].record?.status, 'ACTIVE');
    assert.equal(history[1].record?.status, 'REVOKED');
    assert.equal(history[0].isDelete, false);
    assert.ok(history[0].timestamp < history[1].timestamp);
    assert.equal(history[1].txId, revoked.revocation?.txId);
  });
});
