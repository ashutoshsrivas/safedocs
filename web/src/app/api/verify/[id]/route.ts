import { publicRoute } from "@/server/http/route";
import { LIMITS } from "@/server/security/rate-limit";
import { verifyDocument } from "@/server/services/verify";

/** Public verification result as JSON (for integrations, e.g. an employer's HR system). */
export const GET = publicRoute<{ id: string }>(async ({ params }) => verifyDocument(params.id), { rateLimit: LIMITS.verify });
