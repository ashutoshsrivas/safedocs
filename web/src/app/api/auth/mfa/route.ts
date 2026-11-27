import { z } from "zod";
import { publicRoute, readJson } from "@/server/http/route";
import { LIMITS } from "@/server/security/rate-limit";
import { loginWithMfa } from "@/server/services/auth";

const body = z.object({
  challenge: z.string().min(10).max(2000),
  code: z.string().regex(/^\s*\d{3}\s?\d{3}\s*$/, "Enter the 6-digit code."),
});

export const POST = publicRoute(
  async ({ req, meta }) => {
    const input = await readJson(req, body);
    return { status: "ok", ...(await loginWithMfa(input.challenge, input.code, meta)) };
  },
  { rateLimit: LIMITS.mfa },
);
