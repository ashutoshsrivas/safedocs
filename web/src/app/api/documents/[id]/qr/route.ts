import { z } from "zod";
import { safeFileName } from "@/lib/utils";
import { notFound } from "@/server/errors";
import { route } from "@/server/http/route";
import { getDocument } from "@/server/services/documents";
import { attachment, documentQr } from "@/server/services/exports";
import { normalizeDocumentId } from "@/server/services/verify";

/** Verification QR for one document. ?format=png|svg&size=1024&download=1 */
export const GET = route<{ id: string }>("documents:read", async ({ req, params }) => {
  const id = normalizeDocumentId(params.id);
  if (!id) throw notFound("Document not found.");
  const doc = await getDocument(id);
  const sp = req.nextUrl.searchParams;
  const format = z.enum(["png", "svg"]).parse(sp.get("format") ?? "png");
  const qr = await documentQr(doc.id, format, Number(sp.get("size") ?? 1024));
  const name = `${safeFileName(doc.enrollmentNo)}_${doc.id}-qr.${format}`;
  const body = typeof qr.body === "string" ? qr.body : new Uint8Array(qr.body);
  return new Response(body, { headers: attachment(name, qr.type, sp.get("download") !== "1") });
});
