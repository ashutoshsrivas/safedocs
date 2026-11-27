import "server-only";
import { and, count, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { DocumentKind, DocumentSource, DocumentStatus, PipelineStatus } from "@/lib/constants";
import { db } from "@/server/db";
import { batches, documents, users, type DocumentRow } from "@/server/db/schema";
import { AppError, badRequest, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { kickWorker } from "@/server/jobs/worker";
import { ledger, LedgerError } from "@/server/ledger";
import { logger } from "@/server/logger";
import { sha256Hex } from "@/server/security/crypto";
import type { RequestMeta } from "@/server/security/request";
import { storage } from "@/server/storage";
import { recordAudit } from "./audit";

export const documentSummaryColumns = {
  id: documents.id,
  batchId: documents.batchId,
  kind: documents.kind,
  source: documents.source,
  studentName: documents.studentName,
  enrollmentNo: documents.enrollmentNo,
  program: documents.program,
  issueDate: documents.issueDate,
  status: documents.status,
  pipelineStatus: documents.pipelineStatus,
  lastError: documents.lastError,
  txId: documents.txId,
  blockNumber: documents.blockNumber,
  anchoredAt: documents.anchoredAt,
  fileHash: documents.fileHash,
  createdAt: documents.createdAt,
};

export type DocumentSummary = {
  id: string;
  batchId: string;
  kind: DocumentKind;
  source: DocumentSource;
  studentName: string;
  enrollmentNo: string;
  program: string | null;
  issueDate: string;
  status: DocumentStatus;
  pipelineStatus: PipelineStatus;
  lastError: string | null;
  txId: string | null;
  blockNumber: number | null;
  anchoredAt: Date | null;
  fileHash: string | null;
  createdAt: Date;
};

export type DocumentFilters = {
  q?: string;
  kind?: DocumentKind;
  source?: DocumentSource;
  status?: DocumentStatus;
  pipeline?: PipelineStatus;
  batchId?: string;
};

function whereFor(f: DocumentFilters): SQL | undefined {
  const parts: SQL[] = [];
  if (f.q) {
    const term = `%${f.q.trim()}%`;
    parts.push(or(ilike(documents.studentName, term), ilike(documents.enrollmentNo, term), ilike(documents.id, term))!);
  }
  if (f.kind) parts.push(eq(documents.kind, f.kind));
  if (f.source) parts.push(eq(documents.source, f.source));
  if (f.status) parts.push(eq(documents.status, f.status));
  if (f.pipeline) parts.push(eq(documents.pipelineStatus, f.pipeline));
  if (f.batchId) parts.push(eq(documents.batchId, f.batchId));
  return parts.length ? and(...parts) : undefined;
}

export async function listDocuments(filters: DocumentFilters, page: number, pageSize: number) {
  const where = whereFor(filters);
  const [rows, [total]] = await Promise.all([
    db
      .select(documentSummaryColumns)
      .from(documents)
      .where(where)
      .orderBy(desc(documents.createdAt), documents.id)
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ value: count() }).from(documents).where(where),
  ]);
  return { rows: rows as DocumentSummary[], total: total?.value ?? 0 };
}

export type DocumentDetail = DocumentRow & { batchName: string; createdByName: string | null; revokedByName: string | null };

export async function getDocument(id: string): Promise<DocumentDetail> {
  const revoker = sql<string | null>`(select name from users r where r.id = ${documents.revokedBy})`;
  const [row] = await db
    .select({ doc: documents, batchName: batches.name, createdByName: users.name, revokedByName: revoker })
    .from(documents)
    .innerJoin(batches, eq(batches.id, documents.batchId))
    .leftJoin(users, eq(users.id, documents.createdBy))
    .where(eq(documents.id, id))
    .limit(1);
  if (!row) throw notFound("Document not found.");
  return { ...row.doc, batchName: row.batchName, createdByName: row.createdByName, revokedByName: row.revokedByName };
}

/** Read and decrypt the stored PDF, refusing to return it if its hash no longer matches. */
export async function readDocumentFile(doc: Pick<DocumentRow, "id" | "fileKey" | "fileHash">, expectedHash?: string): Promise<Buffer> {
  if (!doc.fileKey || !doc.fileHash) throw badRequest("This document's PDF has not been generated yet.");
  const bytes = await storage.getFile(doc.fileKey);
  const actual = sha256Hex(bytes);
  const expected = expectedHash ?? doc.fileHash;
  if (actual !== expected) {
    logger.error("stored file hash mismatch — possible tampering", { documentId: doc.id, expected, actual });
    throw new AppError("INTEGRITY_FAILURE", "The stored file does not match its registered fingerprint. It has been withheld.");
  }
  return bytes;
}

export async function revokeDocument(actor: SessionUser, id: string, reason: string, meta: RequestMeta): Promise<DocumentDetail> {
  const doc = await getDocument(id);
  if (doc.status === "REVOKED") throw badRequest("This document is already revoked.");
  if (doc.pipelineStatus !== "ANCHORED") throw badRequest("Only documents registered on the blockchain can be revoked.");

  let revokedAt = new Date();
  let txId: string | null = null;
  try {
    const res = await ledger().revoke(id, reason, actor.email);
    txId = res.txId;
    revokedAt = new Date(res.result.revocation?.revokedAt ?? revokedAt);
  } catch (err) {
    if (!(err instanceof LedgerError && err.code === "ALREADY_REVOKED")) throw err;
    const record = await ledger().query(id);
    txId = record?.revocation?.txId ?? null;
    if (record?.revocation) revokedAt = new Date(record.revocation.revokedAt);
  }

  await db
    .update(documents)
    .set({ status: "REVOKED", revokedAt, revokedReason: reason, revokedBy: actor.id, revokeTxId: txId })
    .where(eq(documents.id, id));
  await recordAudit({ actor, action: "document.revoked", targetType: "document", targetId: id, details: { reason, txId }, meta });
  return getDocument(id);
}

export async function retryDocument(actor: SessionUser, id: string, meta: RequestMeta): Promise<void> {
  const doc = await getDocument(id);
  if (doc.pipelineStatus !== "FAILED") throw badRequest("Only failed documents can be retried.");
  await db
    .update(documents)
    .set({ pipelineStatus: doc.fileKey ? "STORED" : "QUEUED", attempts: 0, lastError: null, nextAttemptAt: new Date() })
    .where(eq(documents.id, id));
  await recordAudit({ actor, action: "document.retried", targetType: "document", targetId: id, meta });
  kickWorker();
}

export type DocumentStats = {
  total: number;
  anchored: number;
  inProgress: number;
  failed: number;
  revoked: number;
  generated: number;
  uploaded: number;
  last30Days: number;
};

export async function documentStats(): Promise<DocumentStats> {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      anchored: sql<number>`count(*) filter (where ${documents.pipelineStatus} = 'ANCHORED')::int`,
      inProgress: sql<number>`count(*) filter (where ${documents.pipelineStatus} in ('QUEUED','GENERATING','STORED','ANCHORING'))::int`,
      failed: sql<number>`count(*) filter (where ${documents.pipelineStatus} = 'FAILED')::int`,
      revoked: sql<number>`count(*) filter (where ${documents.status} = 'REVOKED')::int`,
      generated: sql<number>`count(*) filter (where ${documents.source} = 'GENERATED')::int`,
      uploaded: sql<number>`count(*) filter (where ${documents.source} = 'UPLOADED')::int`,
      last30Days: sql<number>`count(*) filter (where ${documents.createdAt} > now() - interval '30 days')::int`,
    })
    .from(documents);
  return row!;
}
