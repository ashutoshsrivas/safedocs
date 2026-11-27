import { z } from "zod";
import { DOCUMENT_KINDS } from "@/lib/constants";
import { readJson, route } from "@/server/http/route";
import { createTemplate, listTemplates } from "@/server/services/templates";

const body = z.object({
  name: z.string().trim().min(2, "Give the template a name.").max(120),
  description: z.string().max(500).optional(),
  kind: z.enum(DOCUMENT_KINDS),
  presetId: z.string().max(60).optional(),
  definition: z.unknown().optional(),
});

export const GET = route("templates:read", async ({ req }) => {
  const includeArchived = req.nextUrl.searchParams.get("archived") === "1";
  return { templates: await listTemplates({ includeArchived }) };
});

export const POST = route("templates:write", async ({ req, auth, meta }) => {
  const input = await readJson(req, body);
  const template = await createTemplate(auth.user, input, meta);
  return { template };
});
