import { z } from "zod";
import { readJson, route } from "@/server/http/route";
import { beginTotpEnrollment, confirmTotpEnrollment, disableTotp } from "@/server/services/auth";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("begin") }),
  z.object({ action: z.literal("confirm"), code: z.string().regex(/^\s*\d{3}\s?\d{3}\s*$/, "Enter the 6-digit code.") }),
  z.object({ action: z.literal("disable"), password: z.string().min(1, "Enter your password.").max(200) }),
]);

export const POST = route(
  null,
  async ({ req, auth, meta }) => {
    const input = await readJson(req, body);
    switch (input.action) {
      case "begin":
        return beginTotpEnrollment(auth.user);
      case "confirm":
        await confirmTotpEnrollment(auth.user, input.code, meta);
        return { ok: true };
      case "disable":
        await disableTotp(auth.user, input.password, meta);
        return { ok: true };
    }
  },
  { allowIncompleteSetup: true },
);
