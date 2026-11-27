import { z } from "zod";
import { DOCUMENT_KINDS, DOCUMENT_SOURCES, DOCUMENT_STATUSES, PIPELINE_STATUSES } from "@/lib/constants";
import { pageParams, route } from "@/server/http/route";
import { listDocuments } from "@/server/services/documents";

const filters = z.object({
  q: z.string().trim().max(120).optional(),
  kind: z.enum(DOCUMENT_KINDS).optional(),
  source: z.enum(DOCUMENT_SOURCES).optional(),
  status: z.enum(DOCUMENT_STATUSES).optional(),
  pipeline: z.enum(PIPELINE_STATUSES).optional(),
  batchId: z.uuid().optional(),
});

export const GET = route("documents:read", async ({ req }) => {
  const { page, pageSize } = pageParams(req);
  const sp = Object.fromEntries([...req.nextUrl.searchParams.entries()].filter(([, v]) => v !== ""));
  return listDocuments(filters.parse(sp), page, pageSize);
});
