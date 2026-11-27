import { z } from "zod";
import { DOCUMENT_KINDS } from "@/lib/constants";
import { readJson, route } from "@/server/http/route";
import { createUploadBatch } from "@/server/services/batches";

const body = z.object({
  name: z.string().trim().min(2, "Give the batch a name.").max(160),
  kind: z.enum(DOCUMENT_KINDS),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the issue date."),
  notes: z.string().max(1000).optional(),
});

/** Start an upload batch; scanned files are then added one by one with POST /api/batches/:id/files. */
export const POST = route("documents:issue", async ({ req, auth, meta }) => {
  const input = await readJson(req, body);
  return { batch: await createUploadBatch(auth.user, input, meta) };
});
