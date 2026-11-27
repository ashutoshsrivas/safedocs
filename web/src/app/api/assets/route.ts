import { LIMITS } from "@/lib/constants";
import { badRequest, tooLarge } from "@/server/errors";
import { route } from "@/server/http/route";
import { listAssets, uploadAsset } from "@/server/services/assets";

export const GET = route("templates:read", async () => ({ assets: await listAssets() }));

export const POST = route("templates:write", async ({ req, auth, meta }) => {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > LIMITS.maxAssetBytes + 64 * 1024) throw tooLarge("Assets can be at most 4 MB.");
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw badRequest("Choose a file to upload.");
  const asset = await uploadAsset(auth.user, { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, meta);
  return { asset };
});
