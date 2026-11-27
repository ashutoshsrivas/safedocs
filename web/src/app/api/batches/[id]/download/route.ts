import { z } from "zod";
import { safeFileName } from "@/lib/utils";
import { badRequest } from "@/server/errors";
import { route } from "@/server/http/route";
import { recordAudit } from "@/server/services/audit";
import { getBatch } from "@/server/services/batches";
import {
  attachment,
  batchLabelSheet,
  batchManifestCsv,
  batchMergedPdf,
  batchPdfZip,
  batchQrZip,
} from "@/server/services/exports";

const FORMATS = ["zip", "merged", "qr", "labels", "manifest"] as const;

/**
 * Bulk downloads. Only documents already registered on the blockchain are included.
 *   zip      – every PDF (each with its verification QR) + manifest.csv        (generated batches)
 *   merged   – one print-ready PDF                                             (generated batches)
 *   qr       – QR codes as PNG + SVG + links.csv                               (any batch, meant for scans)
 *   labels   – A4 sheet of QR stickers (3 × 7)                                 (any batch, meant for scans)
 *   manifest – CSV of IDs, links, hashes and transaction IDs                   (any batch)
 */
export const GET = route<{ id: string }>("documents:read", async ({ req, params, auth, meta }) => {
  const id = z.uuid().parse(params.id);
  const format = z.enum(FORMATS).parse(req.nextUrl.searchParams.get("format") ?? "zip");
  const batch = await getBatch(id);
  if (batch.counts.ANCHORED === 0) throw badRequest("No documents in this batch are registered on the blockchain yet.");
  if ((format === "zip" || format === "merged") && batch.source !== "GENERATED") {
    throw badRequest("Scanned batches are downloaded as QR codes and links.");
  }

  await recordAudit({ actor: auth.user, action: "batch.downloaded", targetType: "batch", targetId: id, details: { format }, meta });
  const base = safeFileName(batch.name, "batch");

  switch (format) {
    case "zip":
      return new Response(batchPdfZip(id), { headers: attachment(`${base}-documents.zip`, "application/zip") });
    case "qr":
      return new Response(batchQrZip(id), { headers: attachment(`${base}-qr-codes.zip`, "application/zip") });
    case "merged":
      return new Response(new Uint8Array(await batchMergedPdf(id)), { headers: attachment(`${base}-print.pdf`, "application/pdf") });
    case "labels":
      return new Response(new Uint8Array(await batchLabelSheet(id)), { headers: attachment(`${base}-qr-labels.pdf`, "application/pdf") });
    case "manifest":
      return new Response(await batchManifestCsv(id), { headers: attachment(`${base}-links.csv`, "text/csv; charset=utf-8") });
  }
});
