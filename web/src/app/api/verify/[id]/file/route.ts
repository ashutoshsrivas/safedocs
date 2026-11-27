import { publicRoute } from "@/server/http/route";
import { LIMITS } from "@/server/security/rate-limit";
import { attachment } from "@/server/services/exports";
import { publicDocumentFile } from "@/server/services/verify";

/** The archived original, served only after it re-matches the on-chain SHA-256. */
export const GET = publicRoute<{ id: string }>(
  async ({ params, req }) => {
    const { id, bytes } = await publicDocumentFile(params.id);
    const inline = req.nextUrl.searchParams.get("download") !== "1";
    return new Response(new Uint8Array(bytes), { headers: attachment(`${id}.pdf`, "application/pdf", inline) });
  },
  { rateLimit: LIMITS.verifyFile },
);
