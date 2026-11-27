import { z } from "zod";
import { DOCUMENT_KINDS } from "@/lib/constants";
import { badRequest, tooLarge } from "@/server/errors";
import { route } from "@/server/http/route";
import { addUploadedDocument, maxUploadBytes } from "@/server/services/batches";

const fieldsSchema = z
  .record(z.string().max(40), z.string().max(500))
  .refine((f) => Boolean(f.studentName?.trim()), "Student name is required.")
  .refine((f) => Boolean(f.enrollmentNo?.trim()), "Enrollment number is required.");

const metaSchema = z.object({
  fields: fieldsSchema,
  kind: z.enum(DOCUMENT_KINDS).optional(),
  issueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .or(z.literal("").transform(() => undefined)),
});

/** Register one scanned PDF/JPEG/PNG in an upload batch. Form fields: file, meta (JSON). */
export const POST = route<{ id: string }>("documents:issue", async ({ req, params, auth, meta }) => {
  const batchId = z.uuid().parse(params.id);
  const limit = maxUploadBytes();
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > limit + 256 * 1024) throw tooLarge(`Files can be at most ${Math.round(limit / 1024 / 1024)} MB.`);

  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a file.");
  if (file.size === 0) throw badRequest("The file is empty.");
  if (file.size > limit) throw tooLarge(`Files can be at most ${Math.round(limit / 1024 / 1024)} MB.`);

  let rawMeta: unknown;
  try {
    rawMeta = JSON.parse(String(form.get("meta") ?? "{}"));
  } catch {
    throw badRequest("Document details are not valid JSON.");
  }
  const details = metaSchema.parse(rawMeta);
  const result = await addUploadedDocument(
    auth.user,
    batchId,
    {
      bytes: new Uint8Array(await file.arrayBuffer()),
      filename: file.name,
      fields: details.fields as { studentName: string; enrollmentNo: string },
      kind: details.kind,
      issueDate: details.issueDate,
    },
    meta,
  );
  return { document: result };
});
