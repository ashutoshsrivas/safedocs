import "server-only";
import { and, asc, eq, gt } from "drizzle-orm";
import { Zip, ZipPassThrough } from "fflate";
import QRCode from "qrcode";
import { DOCUMENT_KIND_LABELS, LIMITS } from "@/lib/constants";
import { safeFileName } from "@/lib/utils";
import { db } from "@/server/db";
import { documents, type DocumentRow } from "@/server/db/schema";
import { env, verifyUrl } from "@/server/env";
import { badRequest } from "@/server/errors";
import { renderLabelSheet } from "@/server/pdf/labels";
import { mergePdfs } from "@/server/pdf/render";
import { toCsv } from "./csv";
import { readDocumentFile } from "./documents";

const PAGE = 100;

/** Iterate the registered (anchored, not revoked) documents of a batch in stable order. */
async function* anchoredDocuments(batchId: string, includeRevoked = false): AsyncGenerator<DocumentRow> {
  let after = "";
  for (;;) {
    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.batchId, batchId), eq(documents.pipelineStatus, "ANCHORED"), gt(documents.id, after)))
      .orderBy(asc(documents.id))
      .limit(PAGE);
    for (const row of rows) if (includeRevoked || row.status === "ACTIVE") yield row;
    if (rows.length < PAGE) return;
    after = rows[rows.length - 1]!.id;
  }
}

function baseName(doc: Pick<DocumentRow, "enrollmentNo" | "studentName" | "id">): string {
  return `${safeFileName(doc.enrollmentNo)}_${safeFileName(doc.studentName)}_${doc.id}`;
}

type Entry = { name: string; data: Uint8Array };

/** ZIP as a pull-based stream: one entry is produced per pull, so memory stays bounded. */
function zipStream(next: () => Promise<Entry | null>): ReadableStream<Uint8Array> {
  let zip: Zip;
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        zip = new Zip((err, chunk, final) => {
          if (err) return controller.error(err);
          controller.enqueue(chunk);
          if (final) controller.close();
        });
      },
      async pull(controller) {
        try {
          const entry = await next();
          if (!entry) return zip.end();
          const file = new ZipPassThrough(entry.name);
          file.mtime = new Date();
          zip.add(file);
          file.push(entry.data, true);
        } catch (err) {
          controller.error(err);
        }
      },
      cancel() {
        zip?.terminate();
      },
    },
    { highWaterMark: 8 },
  );
}

const MANIFEST_HEADERS = [
  "document_id",
  "enrollment_no",
  "student_name",
  "document_type",
  "issue_date",
  "status",
  "verify_url",
  "sha256",
  "metadata_sha256",
  "tx_id",
  "block_number",
];

function manifestRow(doc: DocumentRow) {
  return [
    doc.id,
    doc.enrollmentNo,
    doc.studentName,
    DOCUMENT_KIND_LABELS[doc.kind],
    doc.issueDate,
    doc.status,
    verifyUrl(doc.id),
    doc.fileHash,
    doc.metadataHash,
    doc.txId,
    doc.blockNumber,
  ];
}

const encoder = new TextEncoder();

/** All registered PDFs of a batch (each already carries its verification QR) plus manifest.csv. */
export function batchPdfZip(batchId: string): ReadableStream<Uint8Array> {
  const iterator = anchoredDocuments(batchId);
  const manifest: unknown[][] = [];
  let done = false;
  return zipStream(async () => {
    if (done) return null;
    const { value, done: finished } = await iterator.next();
    if (finished) {
      done = true;
      return { name: "manifest.csv", data: encoder.encode(toCsv(MANIFEST_HEADERS, manifest as string[][])) };
    }
    manifest.push(manifestRow(value));
    return { name: `documents/${baseName(value)}.pdf`, data: await readDocumentFile(value) };
  });
}

/** QR images (PNG 1024 px + SVG) and links.csv for every registered document in a batch. */
export function batchQrZip(batchId: string): ReadableStream<Uint8Array> {
  const iterator = anchoredDocuments(batchId);
  const queue: Entry[] = [];
  const manifest: unknown[][] = [];
  let done = false;
  return zipStream(async () => {
    if (queue.length) return queue.shift()!;
    if (done) return null;
    const { value, done: finished } = await iterator.next();
    if (finished) {
      done = true;
      return { name: "links.csv", data: encoder.encode(toCsv(MANIFEST_HEADERS, manifest as string[][])) };
    }
    const url = verifyUrl(value.id);
    manifest.push(manifestRow(value));
    const [png, svg] = await Promise.all([
      QRCode.toBuffer(url, { type: "png", width: 1024, margin: 2, errorCorrectionLevel: "M" }),
      QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" }),
    ]);
    queue.push({ name: `svg/${baseName(value)}.svg`, data: encoder.encode(svg) });
    return { name: `png/${baseName(value)}.png`, data: png };
  });
}

export async function batchManifestCsv(batchId: string): Promise<string> {
  const rows: unknown[][] = [];
  for await (const doc of anchoredDocuments(batchId, true)) rows.push(manifestRow(doc));
  return toCsv(MANIFEST_HEADERS, rows as string[][]);
}

/** One PDF with every document of the batch, for bulk printing. */
export async function batchMergedPdf(batchId: string): Promise<Uint8Array> {
  const files: Uint8Array[] = [];
  for await (const doc of anchoredDocuments(batchId)) {
    if (files.length >= LIMITS.maxMergedDocs) {
      throw badRequest(`Merged PDFs are limited to ${LIMITS.maxMergedDocs} documents. Download the ZIP instead.`);
    }
    files.push(await readDocumentFile(doc));
  }
  if (files.length === 0) throw badRequest("No registered documents in this batch yet.");
  return mergePdfs(files);
}

export async function batchLabelSheet(batchId: string): Promise<Uint8Array> {
  const items = [];
  for await (const doc of anchoredDocuments(batchId)) {
    items.push({
      id: doc.id,
      studentName: doc.studentName,
      enrollmentNo: doc.enrollmentNo,
      kindLabel: DOCUMENT_KIND_LABELS[doc.kind],
      url: verifyUrl(doc.id),
    });
  }
  if (items.length === 0) throw badRequest("No registered documents in this batch yet.");
  return renderLabelSheet(items, env().INSTITUTION_SHORT_NAME);
}

export async function documentQr(id: string, format: "png" | "svg", size: number): Promise<{ body: Buffer | string; type: string }> {
  const url = verifyUrl(id);
  if (format === "svg") {
    return { body: await QRCode.toString(url, { type: "svg", margin: 2, errorCorrectionLevel: "M" }), type: "image/svg+xml" };
  }
  const width = Math.max(128, Math.min(2048, Math.round(size) || 1024));
  return { body: await QRCode.toBuffer(url, { type: "png", width, margin: 2, errorCorrectionLevel: "M" }), type: "image/png" };
}

export function attachment(filename: string, type: string, inline = false): HeadersInit {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
  return {
    "Content-Type": type,
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
}
