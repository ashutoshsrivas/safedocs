import { safeFileName } from "@/lib/utils";
import { notFound } from "@/server/errors";
import { route } from "@/server/http/route";
import { recordAudit } from "@/server/services/audit";
import { getDocument, readDocumentFile } from "@/server/services/documents";
import { attachment } from "@/server/services/exports";
import { normalizeDocumentId } from "@/server/services/verify";

/** Staff download of the archived PDF (integrity-checked). ?inline=1 to view in the browser. */
export const GET = route<{ id: string }>("documents:read", async ({ req, params, auth, meta }) => {
  const id = normalizeDocumentId(params.id);
  if (!id) throw notFound("Document not found.");
  const doc = await getDocument(id);
  const bytes = await readDocumentFile(doc);
  const inline = req.nextUrl.searchParams.get("inline") === "1";
  if (!inline) {
    await recordAudit({ actor: auth.user, action: "document.downloaded", targetType: "document", targetId: id, meta });
  }
  const name = `${safeFileName(doc.enrollmentNo)}_${safeFileName(doc.studentName)}_${doc.id}.pdf`;
  return new Response(new Uint8Array(bytes), { headers: attachment(name, "application/pdf", inline) });
});
