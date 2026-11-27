import { z } from "zod";
import { route } from "@/server/http/route";
import { getAssetData } from "@/server/services/assets";

export const GET = route<{ id: string }>("templates:read", async ({ params, req }) => {
  const asset = await getAssetData(z.uuid().parse(params.id));
  const etag = `"${asset.sha256}"`;
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304 });
  return new Response(new Uint8Array(asset.data), {
    headers: {
      "Content-Type": asset.mimeType,
      "Cache-Control": "private, max-age=86400, immutable",
      ETag: etag,
      "Content-Security-Policy": "default-src 'none'",
    },
  });
});
