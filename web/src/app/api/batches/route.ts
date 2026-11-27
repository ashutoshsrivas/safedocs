import { DOCUMENT_SOURCES, type DocumentSource } from "@/lib/constants";
import { pageParams, route } from "@/server/http/route";
import { listBatches } from "@/server/services/batches";

export const GET = route("documents:read", async ({ req }) => {
  const { page, pageSize } = pageParams(req);
  const source = req.nextUrl.searchParams.get("source");
  return listBatches({
    page,
    pageSize,
    source: DOCUMENT_SOURCES.includes(source as DocumentSource) ? (source as DocumentSource) : undefined,
  });
});
