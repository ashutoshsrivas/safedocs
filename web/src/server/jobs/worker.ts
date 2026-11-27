import "server-only";
import { eq, inArray, sql } from "drizzle-orm";
import { DOCUMENT_KIND_LABELS, LIMITS, type PipelineStatus } from "@/lib/constants";
import { referencedAssetIds, type TemplateDefinition } from "@/lib/template/schema";
import { purgeExpiredSessions } from "@/server/auth/session";
import { db } from "@/server/db";
import { documents, type DocumentRow } from "@/server/db/schema";
import { env, verifyUrl } from "@/server/env";
import { ledger, LedgerError, type ChainRecord, type IssueInput } from "@/server/ledger";
import { logger } from "@/server/logger";
import { renderTemplatePdf, type RenderAssets } from "@/server/pdf/render";
import { sha256Hex } from "@/server/security/crypto";
import { recordAudit } from "@/server/services/audit";
import { loadRenderAssets } from "@/server/services/assets";
import { getTemplateVersion, systemValues } from "@/server/services/templates";
import { documentFileKey, storage } from "@/server/storage";

/**
 * Durable, restart-safe pipeline backed by Postgres row state:
 *   QUEUED → GENERATING → STORED → ANCHORING → ANCHORED  (or FAILED after MAX_ATTEMPTS)
 * Rows are claimed with FOR UPDATE SKIP LOCKED, so several app instances can run workers safely.
 * Anchoring is idempotent: a document whose previous attempt may have committed is reconciled
 * against the ledger before it is submitted again.
 */

const MAX_ATTEMPTS = 6;
const GENERATE_CHUNK = 20;
const STALE_MINUTES = 5;

type Loop = { running: boolean; again: boolean; timer: NodeJS.Timeout | null };
type WorkerState = { started: boolean; generate: Loop; anchor: Loop; lastHousekeeping: number };

const g = globalThis as unknown as { __safedocsWorker?: WorkerState };

function state(): WorkerState {
  g.__safedocsWorker ??= {
    started: false,
    generate: { running: false, again: false, timer: null },
    anchor: { running: false, again: false, timer: null },
    lastHousekeeping: 0,
  };
  return g.__safedocsWorker;
}

function backoffMs(attempts: number): number {
  return Math.min(10 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1));
}

async function claim(from: PipelineStatus, to: PipelineStatus, limit: number): Promise<string[]> {
  const result = await db.execute<{ id: string }>(sql`
    update documents set pipeline_status = ${to}, locked_at = now(), updated_at = now()
    where id in (
      select id from documents
      where pipeline_status = ${from} and next_attempt_at <= now()
      order by created_at, id
      limit ${limit}
      for update skip locked
    )
    returning id`);
  return result.rows.map((r) => r.id);
}

async function recoverStale(): Promise<void> {
  await db.execute(sql`
    update documents set pipeline_status = 'QUEUED', locked_at = null
    where pipeline_status = 'GENERATING' and locked_at < now() - make_interval(mins => ${STALE_MINUTES})`);
  // An interrupted anchoring attempt may have committed: bump attempts so it is reconciled first.
  await db.execute(sql`
    update documents set pipeline_status = 'STORED', locked_at = null, attempts = attempts + 1
    where pipeline_status = 'ANCHORING' and locked_at < now() - make_interval(mins => ${STALE_MINUTES})`);
}

async function retryLater(doc: DocumentRow, back: "QUEUED" | "STORED", message: string): Promise<void> {
  const attempts = doc.attempts + 1;
  const failed = attempts >= MAX_ATTEMPTS;
  await db
    .update(documents)
    .set({
      pipelineStatus: failed ? "FAILED" : back,
      attempts,
      lastError: message.slice(0, 1000),
      lockedAt: null,
      nextAttemptAt: new Date(Date.now() + backoffMs(attempts)),
    })
    .where(eq(documents.id, doc.id));
  if (failed) logger.error("document failed permanently", { documentId: doc.id, message });
}

async function failNow(doc: DocumentRow, message: string): Promise<void> {
  await db
    .update(documents)
    .set({ pipelineStatus: "FAILED", attempts: doc.attempts + 1, lastError: message.slice(0, 1000), lockedAt: null })
    .where(eq(documents.id, doc.id));
  await recordAudit({ action: "document.anchor_failed", targetType: "document", targetId: doc.id, details: { message } });
  logger.error("document failed", { documentId: doc.id, message });
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

type PreparedTemplate = { definition: TemplateDefinition; assets: RenderAssets };

async function generateChunk(): Promise<number> {
  const ids = await claim("QUEUED", "GENERATING", GENERATE_CHUNK);
  if (ids.length === 0) return 0;
  const rows = await db.select().from(documents).where(inArray(documents.id, ids));
  const prepared = new Map<string, PreparedTemplate>();
  const config = env();

  for (const doc of rows) {
    try {
      if (!doc.templateId || doc.templateVersion === null) throw new Error("Template reference is missing.");
      const key = `${doc.templateId}:${doc.templateVersion}`;
      let tpl = prepared.get(key);
      if (!tpl) {
        const version = await getTemplateVersion(doc.templateId, doc.templateVersion);
        tpl = { definition: version.definition, assets: await loadRenderAssets(referencedAssetIds(version.definition)) };
        prepared.set(key, tpl);
      }
      const url = verifyUrl(doc.id);
      const bytes = await renderTemplatePdf({
        definition: tpl.definition,
        fields: doc.data.fields,
        subjects: doc.data.subjects,
        system: systemValues({ id: doc.id, issueDate: doc.issueDate, kind: doc.kind }),
        qrText: url,
        assets: tpl.assets,
        info: {
          title: `${DOCUMENT_KIND_LABELS[doc.kind]} — ${doc.studentName}`,
          subject: `${config.INSTITUTION_NAME} document ${doc.id}`,
          author: config.INSTITUTION_NAME,
          keywords: [doc.id, url],
          createdAt: new Date(`${doc.issueDate}T00:00:00Z`),
        },
      });
      const fileKey = documentFileKey(doc.id);
      await storage.putFile(fileKey, bytes);
      await db
        .update(documents)
        .set({
          fileKey,
          fileHash: sha256Hex(bytes),
          fileSize: bytes.length,
          pipelineStatus: "STORED",
          attempts: 0,
          lastError: null,
          lockedAt: null,
          nextAttemptAt: new Date(),
        })
        .where(eq(documents.id, doc.id));
    } catch (err) {
      logger.warn("pdf generation failed", { documentId: doc.id, err });
      await retryLater(doc, "QUEUED", `PDF generation failed: ${(err as Error).message}`);
    }
  }
  kickLoop("anchor");
  return rows.length;
}

// ---------------------------------------------------------------------------
// Anchoring
// ---------------------------------------------------------------------------

function toIssueInput(doc: DocumentRow): IssueInput {
  return {
    id: doc.id,
    fileHash: doc.fileHash!,
    metadataHash: doc.metadataHash,
    kind: doc.kind,
    source: doc.source,
    subjectRef: doc.subjectRef,
    batchId: doc.batchId,
    templateId: doc.templateId,
    supersedes: doc.supersedes,
    issuedBy: doc.createdBy ?? "system",
  };
}

async function markAnchored(doc: DocumentRow, record: ChainRecord, txId: string | null, blockNumber: number | null) {
  await db
    .update(documents)
    .set({
      pipelineStatus: "ANCHORED",
      txId: txId ?? record.issueTxId,
      blockNumber,
      anchoredAt: new Date(record.issuedAt),
      lastError: null,
      lockedAt: null,
      ...(record.status === "REVOKED" && record.revocation
        ? { status: "REVOKED" as const, revokedAt: new Date(record.revocation.revokedAt), revokedReason: record.revocation.reason, revokeTxId: record.revocation.txId }
        : {}),
    })
    .where(eq(documents.id, doc.id));
}

/** Decide what to do with a document after a non-transient ledger rejection. */
async function resolveRejection(doc: DocumentRow, err: LedgerError): Promise<void> {
  if (err.code === "DOCUMENT_EXISTS") {
    const record = await ledger().query(doc.id);
    if (record && record.fileHash === doc.fileHash) return markAnchored(doc, record, null, null);
    return failNow(doc, "Another record already uses this document ID on the blockchain.");
  }
  if (err.code === "HASH_EXISTS") {
    const record = await ledger().queryByHash(doc.fileHash!);
    if (record?.id === doc.id) return markAnchored(doc, record, null, null);
    return failNow(doc, `This exact file is already registered on the blockchain as ${record?.id ?? "another document"}.`);
  }
  if (err.code === "FORBIDDEN") {
    return failNow(doc, `The application's blockchain identity is not allowed to issue documents: ${err.message}`);
  }
  return failNow(doc, `The blockchain rejected this document: ${err.message}`);
}

async function anchorOne(doc: DocumentRow): Promise<void> {
  try {
    const res = await ledger().issueMany([toIssueInput(doc)]);
    await markAnchored(doc, res.result[0]!, res.txId, res.blockNumber);
  } catch (err) {
    const le = err instanceof LedgerError ? err : new LedgerError("UNKNOWN", (err as Error).message);
    if (le.transient) await retryLater(doc, "STORED", le.message);
    else await resolveRejection(doc, le);
  }
}

async function anchorChunk(): Promise<number> {
  const ids = await claim("STORED", "ANCHORING", LIMITS.ledgerChunk);
  if (ids.length === 0) return 0;
  const rows = await db.select().from(documents).where(inArray(documents.id, ids));

  // Reconcile documents whose previous attempt might have committed.
  const pending: DocumentRow[] = [];
  for (const doc of rows) {
    if (!doc.fileHash) {
      await failNow(doc, "File fingerprint missing.");
      continue;
    }
    if (doc.attempts === 0) {
      pending.push(doc);
      continue;
    }
    try {
      const record = await ledger().query(doc.id);
      if (!record) pending.push(doc);
      else if (record.fileHash === doc.fileHash) await markAnchored(doc, record, null, null);
      else await failNow(doc, "The blockchain holds a different fingerprint for this document ID.");
    } catch (err) {
      await retryLater(doc, "STORED", `Ledger unreachable: ${(err as Error).message}`);
    }
  }
  if (pending.length === 0) return rows.length;

  try {
    const res = await ledger().issueMany(pending.map(toIssueInput));
    const byId = new Map(res.result.map((r) => [r.id, r]));
    for (const doc of pending) await markAnchored(doc, byId.get(doc.id)!, res.txId, res.blockNumber);
    await recordAudit({
      action: "document.anchored",
      targetType: "transaction",
      targetId: res.txId,
      details: { count: pending.length, blockNumber: res.blockNumber, ids: pending.slice(0, 100).map((d) => d.id) },
    });
    logger.info("anchored documents", { count: pending.length, txId: res.txId, blockNumber: res.blockNumber });
  } catch (err) {
    const le = err instanceof LedgerError ? err : new LedgerError("UNKNOWN", (err as Error).message);
    logger.warn("ledger submission failed", { code: le.code, message: le.message, count: pending.length });
    if (le.transient) {
      for (const doc of pending) await retryLater(doc, "STORED", le.message);
    } else if (pending.length === 1) {
      await resolveRejection(pending[0]!, le);
    } else {
      // One bad record rejects the whole atomic batch: isolate it by submitting one at a time.
      for (const doc of pending) await anchorOne(doc);
    }
  }
  return rows.length;
}

// ---------------------------------------------------------------------------
// Loop control
// ---------------------------------------------------------------------------

async function housekeeping() {
  const s = state();
  if (Date.now() - s.lastHousekeeping < 60 * 60_000) return;
  s.lastHousekeeping = Date.now();
  await purgeExpiredSessions().catch((err) => logger.warn("session purge failed", { err }));
}

const WORK: Record<"generate" | "anchor", () => Promise<number>> = {
  generate: async () => {
    await recoverStale();
    return generateChunk();
  },
  anchor: async () => {
    await housekeeping();
    return anchorChunk();
  },
};

function schedule(name: "generate" | "anchor", delay: number) {
  const loop = state()[name];
  if (loop.timer) clearTimeout(loop.timer);
  loop.timer = setTimeout(() => void run(name), delay);
  loop.timer.unref?.();
}

async function run(name: "generate" | "anchor") {
  const loop = state()[name];
  if (loop.running) {
    loop.again = true;
    return;
  }
  loop.running = true;
  try {
    do {
      loop.again = false;
      if ((await WORK[name]()) > 0) loop.again = true;
    } while (loop.again);
  } catch (err) {
    logger.error(`worker ${name} loop error`, { err });
  } finally {
    loop.running = false;
    schedule(name, env().WORKER_POLL_MS);
  }
}

function kickLoop(name: "generate" | "anchor") {
  const s = state();
  if (!s.started) return;
  if (s[name].running) s[name].again = true;
  else schedule(name, 0);
}

export function kickWorker(): void {
  kickLoop("generate");
  kickLoop("anchor");
}

export function startWorker(): void {
  const s = state();
  if (s.started) return;
  s.started = true;
  logger.info("document worker started", { pollMs: env().WORKER_POLL_MS });
  schedule("generate", 500);
  schedule("anchor", 1000);
}
