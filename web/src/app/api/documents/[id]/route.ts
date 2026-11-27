import { z } from "zod";
import { can } from "@/lib/constants";
import { forbidden, notFound } from "@/server/errors";
import { readJson, route } from "@/server/http/route";
import { ledger } from "@/server/ledger";
import { getDocument, retryDocument, revokeDocument } from "@/server/services/documents";
import { normalizeDocumentId } from "@/server/services/verify";

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("revoke"), reason: z.string().trim().min(3, "Give a reason (at least 3 characters).").max(500) }),
  z.object({ action: z.literal("retry") }),
]);

function idFrom(raw: string): string {
  const id = normalizeDocumentId(raw);
  if (!id) throw notFound("Document not found.");
  return id;
}

/** Document detail plus the live on-chain record and history. */
export const GET = route<{ id: string }>("documents:read", async ({ params }) => {
  const doc = await getDocument(idFrom(params.id));
  const chain = await Promise.all([ledger().query(doc.id), ledger().history(doc.id)])
    .then(([record, history]) => ({ available: true, record, history }))
    .catch((err: Error) => ({ available: false, error: err.message, record: null, history: [] }));
  const { data: _data, metadata: _metadata, ...summary } = doc;
  return { document: summary, data: doc.data, chain };
});

export const POST = route<{ id: string }>("documents:issue", async ({ req, params, auth, meta }) => {
  const id = idFrom(params.id);
  const input = await readJson(req, action);
  if (input.action === "retry") {
    await retryDocument(auth.user, id, meta);
    return { ok: true };
  }
  // Revocation needs the stronger permission.
  if (!can(auth.user.role, "documents:revoke")) throw forbidden("Only administrators can revoke documents.");
  const updated = await revokeDocument(auth.user, id, input.reason, meta);
  return { document: { id: updated.id, status: updated.status, revokedAt: updated.revokedAt, revokeTxId: updated.revokeTxId } };
});
