import { z } from "zod";
import { DOCUMENT_KINDS } from "@/lib/constants";
import { readJson, route } from "@/server/http/route";
import { createTemplate, getTemplate, setTemplateArchived, updateTemplate } from "@/server/services/templates";

const idSchema = z.uuid();

const put = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  description: z.string().max(500).optional(),
  kind: z.enum(DOCUMENT_KINDS).optional(),
  definition: z.unknown().optional(),
  expectedVersion: z.number().int().positive().optional(),
});

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("archive") }),
  z.object({ action: z.literal("restore") }),
  z.object({ action: z.literal("duplicate"), name: z.string().trim().min(2).max(120).optional() }),
]);

export const GET = route<{ id: string }>("templates:read", async ({ params }) => ({
  template: await getTemplate(idSchema.parse(params.id)),
}));

export const PUT = route<{ id: string }>("templates:write", async ({ req, params, auth, meta }) => {
  const input = await readJson(req, put);
  return { template: await updateTemplate(auth.user, idSchema.parse(params.id), input, meta) };
});

export const POST = route<{ id: string }>("templates:write", async ({ req, params, auth, meta }) => {
  const id = idSchema.parse(params.id);
  const input = await readJson(req, action);
  if (input.action === "duplicate") {
    const source = await getTemplate(id);
    const copy = await createTemplate(
      auth.user,
      { name: input.name ?? `${source.name} (copy)`, description: source.description, kind: source.kind, definition: source.definition },
      meta,
    );
    return { template: copy };
  }
  await setTemplateArchived(auth.user, id, input.action === "archive", meta);
  return { ok: true };
});
