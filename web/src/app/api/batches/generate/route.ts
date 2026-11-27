import { z } from "zod";
import { LIMITS } from "@/lib/constants";
import { badRequest, tooLarge } from "@/server/errors";
import { readJson, route } from "@/server/http/route";
import { createGeneratedBatch } from "@/server/services/batches";
import { parseIssuanceCsv, type CsvParseResult } from "@/server/services/csv";
import { getTemplate, getTemplateVersion } from "@/server/services/templates";

const stringRecord = z.record(z.string().max(60), z.string().max(500));

const meta = {
  templateId: z.uuid("Choose a template."),
  name: z.string().trim().min(2, "Give the batch a name.").max(160),
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the issue date."),
  notes: z.string().max(1000).optional(),
  dryRun: z.boolean().optional(),
};

const jsonBody = z.object({
  ...meta,
  records: z.array(z.object({ fields: stringRecord, subjects: z.array(stringRecord).max(60).default([]) })).min(1).max(LIMITS.maxBatchRows),
});

const formMeta = z.object({ ...meta, dryRun: z.enum(["1", "0"]).optional() });

type Preview = Pick<CsvParseResult, "errors" | "warnings" | "matchedColumns" | "ignoredColumns"> & {
  total: number;
  preview: { fields: Record<string, string>; subjects: Record<string, string>[] }[];
};

/**
 * Create a generated batch from a CSV upload (multipart) or explicit records (JSON).
 * With dryRun the input is validated and summarised but nothing is created.
 */
export const POST = route("documents:issue", async ({ req, auth, meta: requestMeta }) => {
  const type = req.headers.get("content-type") ?? "";

  if (type.startsWith("multipart/form-data")) {
    const length = Number(req.headers.get("content-length") ?? "0");
    if (length > LIMITS.maxCsvBytes + 64 * 1024) throw tooLarge("The CSV file can be at most 10 MB.");
    const form = await req.formData();
    const input = formMeta.parse(Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === "string")));
    const file = form.get("csv");
    if (!(file instanceof File)) throw badRequest("Choose a CSV file.");
    if (file.size > LIMITS.maxCsvBytes) throw tooLarge("The CSV file can be at most 10 MB.");

    const template = await getTemplate(input.templateId);
    const version = await getTemplateVersion(template.id, template.version);
    const parsed = parseIssuanceCsv(await file.text(), version.definition);

    if (input.dryRun === "1" || parsed.errors.length > 0) {
      const preview: Preview = {
        total: parsed.records.length,
        errors: parsed.errors,
        warnings: parsed.warnings,
        matchedColumns: parsed.matchedColumns,
        ignoredColumns: parsed.ignoredColumns,
        preview: parsed.records.slice(0, 5).map(({ fields, subjects }) => ({ fields, subjects })),
      };
      return { dryRun: true, valid: parsed.errors.length === 0, ...preview };
    }
    const result = await createGeneratedBatch(
      auth.user,
      { templateId: input.templateId, name: input.name, issueDate: input.issueDate, notes: input.notes, records: parsed.records },
      requestMeta,
    );
    return { dryRun: false, valid: true, ...result };
  }

  const input = await readJson(req, jsonBody);
  if (input.dryRun) return { dryRun: true, valid: true, total: input.records.length };
  return { dryRun: false, valid: true, ...(await createGeneratedBatch(auth.user, input, requestMeta)) };
});
