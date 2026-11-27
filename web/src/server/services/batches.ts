import "server-only";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { DOCUMENT_KINDS, LIMITS, type DocumentKind, type DocumentSource, type PipelineStatus } from "@/lib/constants";
import { db } from "@/server/db";
import { batches, documents, templates, users, type Batch, type NewDocumentRow } from "@/server/db/schema";
import { env } from "@/server/env";
import { badRequest, conflict, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { kickWorker } from "@/server/jobs/worker";
import { intakeScan } from "@/server/pdf/intake";
import { sha256Hex } from "@/server/security/crypto";
import type { RequestMeta } from "@/server/security/request";
import { documentFileKey, storage } from "@/server/storage";
import { recordAudit } from "./audit";
import type { IssuanceRecord } from "./csv";
import { buildMetadata, hashMetadata, newDocumentId, normalizeEnrollment, subjectRefFor } from "./identity";
import { getTemplate, getTemplateVersion } from "./templates";

export type BatchCounts = Record<PipelineStatus, number> & { total: number; revoked: number };
export type BatchState = "PROCESSING" | "COMPLETED" | "COMPLETED_WITH_ERRORS" | "EMPTY";

const emptyCounts = (): BatchCounts => ({
  QUEUED: 0,
  GENERATING: 0,
  STORED: 0,
  ANCHORING: 0,
  ANCHORED: 0,
  FAILED: 0,
  total: 0,
  revoked: 0,
});

export function batchState(c: BatchCounts): BatchState {
  if (c.total === 0) return "EMPTY";
  if (c.QUEUED + c.GENERATING + c.STORED + c.ANCHORING > 0) return "PROCESSING";
  return c.FAILED > 0 ? "COMPLETED_WITH_ERRORS" : "COMPLETED";
}

export async function countsForBatches(ids: string[]): Promise<Map<string, BatchCounts>> {
  const map = new Map<string, BatchCounts>(ids.map((id) => [id, emptyCounts()]));
  if (ids.length === 0) return map;
  const rows = await db
    .select({
      batchId: documents.batchId,
      pipeline: documents.pipelineStatus,
      n: count(),
      revoked: sql<number>`count(*) filter (where ${documents.status} = 'REVOKED')::int`,
    })
    .from(documents)
    .where(inArray(documents.batchId, ids))
    .groupBy(documents.batchId, documents.pipelineStatus);
  for (const row of rows) {
    const c = map.get(row.batchId)!;
    c[row.pipeline] += row.n;
    c.total += row.n;
    c.revoked += row.revoked;
  }
  return map;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertIssueDate(value: string) {
  if (!DATE_RE.test(value) || Number.isNaN(Date.parse(value))) throw badRequest("Issue date must be a valid date (YYYY-MM-DD).");
}

export async function createGeneratedBatch(
  actor: SessionUser,
  input: { templateId: string; name: string; issueDate: string; notes?: string; records: Omit<IssuanceRecord, "rows">[] },
  meta: RequestMeta,
): Promise<{ batchId: string; total: number }> {
  assertIssueDate(input.issueDate);
  if (input.records.length === 0) throw badRequest("Add at least one student.");
  if (input.records.length > LIMITS.maxBatchRows) throw badRequest(`A batch can have at most ${LIMITS.maxBatchRows} documents.`);

  const template = await getTemplate(input.templateId);
  if (template.isArchived) throw badRequest("This template is archived. Restore it before issuing documents.");
  const version = await getTemplateVersion(template.id, template.version);
  const definition = version.definition;
  const allowedFields = new Set(definition.fields.map((f) => f.key));
  const allowedSubjects = new Set(definition.subjectFields.map((s) => s.key));

  const seen = new Set<string>();
  const rows: NewDocumentRow[] = [];
  const batchId = crypto.randomUUID();

  input.records.forEach((record, index) => {
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(record.fields)) if (allowedFields.has(k)) fields[k] = String(v ?? "").trim();
    fields.enrollmentNo = normalizeEnrollment(fields.enrollmentNo ?? "");
    for (const f of definition.fields) {
      if (f.required && !fields[f.key]) throw badRequest(`Record ${index + 1}: ${f.label} is required.`);
    }
    if (seen.has(fields.enrollmentNo)) throw badRequest(`Enrollment number ${fields.enrollmentNo} appears twice.`);
    seen.add(fields.enrollmentNo);
    const subjects = record.subjects.map((s) =>
      Object.fromEntries(Object.entries(s).filter(([k]) => allowedSubjects.has(k)).map(([k, v]) => [k, String(v ?? "").trim()])),
    );

    const id = newDocumentId(template.kind);
    const metadata = buildMetadata({
      id,
      kind: template.kind,
      source: "GENERATED",
      issueDate: input.issueDate,
      fields,
      subjects,
      template: { id: template.id, version: template.version, definitionHash: version.definitionHash },
    });
    rows.push({
      id,
      batchId,
      kind: template.kind,
      source: "GENERATED",
      templateId: template.id,
      templateVersion: template.version,
      studentName: fields.studentName!,
      enrollmentNo: fields.enrollmentNo,
      program: fields.program ?? null,
      issueDate: input.issueDate,
      data: { fields, subjects },
      metadata,
      metadataHash: hashMetadata(metadata),
      subjectRef: subjectRefFor(fields.enrollmentNo),
      pipelineStatus: "QUEUED",
      createdBy: actor.id,
    });
  });

  await db.transaction(async (tx) => {
    await tx.insert(batches).values({
      id: batchId,
      name: input.name.trim(),
      kind: template.kind,
      source: "GENERATED",
      templateId: template.id,
      templateVersion: template.version,
      issueDate: input.issueDate,
      notes: input.notes?.trim() ?? "",
      createdBy: actor.id,
    });
    for (let i = 0; i < rows.length; i += 500) await tx.insert(documents).values(rows.slice(i, i + 500));
  });

  await recordAudit({
    actor,
    action: "batch.created",
    targetType: "batch",
    targetId: batchId,
    details: { source: "GENERATED", template: template.name, version: template.version, total: rows.length },
    meta,
  });
  kickWorker();
  return { batchId, total: rows.length };
}

export async function createUploadBatch(
  actor: SessionUser,
  input: { name: string; kind: DocumentKind; issueDate: string; notes?: string },
  meta: RequestMeta,
): Promise<Batch> {
  assertIssueDate(input.issueDate);
  const [batch] = await db
    .insert(batches)
    .values({
      name: input.name.trim(),
      kind: input.kind,
      source: "UPLOADED",
      issueDate: input.issueDate,
      notes: input.notes?.trim() ?? "",
      createdBy: actor.id,
    })
    .returning();
  await recordAudit({ actor, action: "batch.created", targetType: "batch", targetId: batch!.id, details: { source: "UPLOADED", kind: input.kind }, meta });
  return batch!;
}

export type UploadFields = Record<string, string> & { studentName: string; enrollmentNo: string };

export async function addUploadedDocument(
  actor: SessionUser,
  batchId: string,
  input: { bytes: Uint8Array; filename: string; fields: UploadFields; kind?: DocumentKind; issueDate?: string },
  meta: RequestMeta,
): Promise<{ id: string; fileHash: string; convertedFromImage: boolean }> {
  const [batch] = await db.select().from(batches).where(eq(batches.id, batchId)).limit(1);
  if (!batch) throw notFound("Batch not found.");
  if (batch.source !== "UPLOADED") throw badRequest("Scanned files can only be added to an upload batch.");

  const kind = input.kind && DOCUMENT_KINDS.includes(input.kind) ? input.kind : batch.kind;
  const issueDate = input.issueDate || batch.issueDate;
  assertIssueDate(issueDate);
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.fields)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(k)) continue;
    const value = String(v ?? "").trim();
    if (value.length > 500) throw badRequest(`${k} is too long.`);
    if (value) fields[k] = value;
  }
  fields.enrollmentNo = normalizeEnrollment(fields.enrollmentNo ?? "");
  if (!fields.studentName) throw badRequest("Student name is required.");
  if (!fields.enrollmentNo) throw badRequest("Enrollment number is required.");

  const scan = await intakeScan(input.bytes);
  const fileHash = sha256Hex(scan.pdf);
  const [duplicate] = await db.select({ id: documents.id }).from(documents).where(eq(documents.fileHash, fileHash)).limit(1);
  if (duplicate) throw conflict(`This exact file is already registered as ${duplicate.id}.`, { documentId: duplicate.id });

  const id = newDocumentId(kind);
  const metadata = buildMetadata({ id, kind, source: "UPLOADED", issueDate, fields, subjects: [], template: null });
  const fileKey = documentFileKey(id);
  await storage.putFile(fileKey, scan.pdf);

  try {
    await db.insert(documents).values({
      id,
      batchId,
      kind,
      source: "UPLOADED",
      studentName: fields.studentName,
      enrollmentNo: fields.enrollmentNo,
      program: fields.program ?? null,
      issueDate,
      data: { fields, subjects: [] },
      metadata,
      metadataHash: hashMetadata(metadata),
      subjectRef: subjectRefFor(fields.enrollmentNo),
      fileKey,
      fileHash,
      fileSize: scan.pdf.length,
      originalFilename: input.filename.slice(0, 200),
      pipelineStatus: "STORED",
      createdBy: actor.id,
    });
  } catch (err) {
    await storage.removeFile(fileKey).catch(() => undefined);
    if ((err as { code?: string }).code === "23505") throw conflict("This exact file was just registered by someone else.");
    throw err;
  }

  await recordAudit({
    actor,
    action: "document.uploaded",
    targetType: "document",
    targetId: id,
    details: { batchId, fileHash, filename: input.filename, convertedFromImage: scan.convertedFromImage },
    meta,
  });
  kickWorker();
  return { id, fileHash, convertedFromImage: scan.convertedFromImage };
}

export type BatchListItem = Batch & {
  templateName: string | null;
  createdByName: string | null;
  counts: BatchCounts;
  state: BatchState;
};

export async function listBatches(opts: { page: number; pageSize: number; source?: DocumentSource }) {
  const where = opts.source ? eq(batches.source, opts.source) : undefined;
  const [rows, [total]] = await Promise.all([
    db
      .select({ batch: batches, templateName: templates.name, createdByName: users.name })
      .from(batches)
      .leftJoin(templates, eq(templates.id, batches.templateId))
      .leftJoin(users, eq(users.id, batches.createdBy))
      .where(where)
      .orderBy(desc(batches.createdAt))
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize),
    db.select({ value: count() }).from(batches).where(where),
  ]);
  const counts = await countsForBatches(rows.map((r) => r.batch.id));
  const items: BatchListItem[] = rows.map((r) => {
    const c = counts.get(r.batch.id)!;
    return { ...r.batch, templateName: r.templateName, createdByName: r.createdByName, counts: c, state: batchState(c) };
  });
  return { items, total: total?.value ?? 0 };
}

export async function getBatch(id: string): Promise<BatchListItem> {
  const [row] = await db
    .select({ batch: batches, templateName: templates.name, createdByName: users.name })
    .from(batches)
    .leftJoin(templates, eq(templates.id, batches.templateId))
    .leftJoin(users, eq(users.id, batches.createdBy))
    .where(eq(batches.id, id))
    .limit(1);
  if (!row) throw notFound("Batch not found.");
  const c = (await countsForBatches([id])).get(id)!;
  return { ...row.batch, templateName: row.templateName, createdByName: row.createdByName, counts: c, state: batchState(c) };
}

export async function retryFailedInBatch(actor: SessionUser, batchId: string, meta: RequestMeta): Promise<number> {
  const updated = await db
    .update(documents)
    .set({
      pipelineStatus: sql`case when ${documents.fileKey} is null then 'QUEUED'::pipeline_status else 'STORED'::pipeline_status end`,
      attempts: 0,
      lastError: null,
      nextAttemptAt: new Date(),
    })
    .where(and(eq(documents.batchId, batchId), eq(documents.pipelineStatus, "FAILED")))
    .returning({ id: documents.id });
  await recordAudit({ actor, action: "document.retried", targetType: "batch", targetId: batchId, details: { count: updated.length }, meta });
  kickWorker();
  return updated.length;
}

export function maxUploadBytes(): number {
  return env().MAX_UPLOAD_MB * 1024 * 1024;
}
