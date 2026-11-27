import { z } from "zod";
import { DOCUMENT_KINDS } from "@/lib/constants";
import { readJson, route } from "@/server/http/route";
import { attachment } from "@/server/services/exports";
import { normalizeDefinition, renderPreview } from "@/server/services/templates";

const stringRecord = z.record(z.string().max(60), z.string().max(500));

const body = z.object({
  definition: z.unknown(),
  kind: z.enum(DOCUMENT_KINDS),
  data: z.object({ fields: stringRecord, subjects: z.array(stringRecord).max(60) }).optional(),
});

/** Render an unsaved definition as a watermarked specimen PDF. Nothing is stored or registered. */
export const POST = route("templates:read", async ({ req }) => {
  const input = await readJson(req, body);
  const definition = await normalizeDefinition(input.definition);
  const pdf = await renderPreview(definition, input.kind, input.data);
  return new Response(new Uint8Array(pdf), { headers: attachment("specimen.pdf", "application/pdf", true) });
});
