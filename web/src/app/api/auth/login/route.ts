import { z } from "zod";
import { publicRoute, readJson } from "@/server/http/route";
import { LIMITS } from "@/server/security/rate-limit";
import { login } from "@/server/services/auth";

const body = z.object({
  email: z.email("Enter a valid email address.").max(200),
  password: z.string().min(1, "Enter your password.").max(200),
});

export const POST = publicRoute(
  async ({ req, meta }) => {
    const input = await readJson(req, body);
    return login(input.email, input.password, meta);
  },
  { rateLimit: LIMITS.login },
);
