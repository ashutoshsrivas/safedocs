import { z } from "zod";
import { publicRoute, readJson } from "@/server/http/route";
import { LIMITS } from "@/server/security/rate-limit";
import { verifyByFileHash } from "@/server/services/verify";

const body = z.object({ fileHash: z.string().regex(/^[a-fA-F0-9]{64}$/, "Invalid file fingerprint.") });

/**
 * Look a file up by its SHA-256. The browser computes the hash locally, so the file
 * being checked never leaves the verifier's device.
 */
export const POST = publicRoute(
  async ({ req }) => {
    const { fileHash } = await readJson(req, body);
    return verifyByFileHash(fileHash);
  },
  { rateLimit: LIMITS.verify },
);
