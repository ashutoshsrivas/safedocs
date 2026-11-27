import { z } from "zod";
import { safeFileName } from "@/lib/utils";
import { route } from "@/server/http/route";
import { sampleIssuanceCsv } from "@/server/services/csv";
import { attachment } from "@/server/services/exports";
import { getTemplate } from "@/server/services/templates";

export const GET = route<{ id: string }>("templates:read", async ({ params }) => {
  const template = await getTemplate(z.uuid().parse(params.id));
  const csv = sampleIssuanceCsv(template.definition);
  return new Response(csv, { headers: attachment(`${safeFileName(template.name)}-sample.csv`, "text/csv; charset=utf-8") });
});
