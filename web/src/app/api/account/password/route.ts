import { z } from "zod";
import { readJson, route } from "@/server/http/route";
import { changePassword } from "@/server/services/auth";

const body = z.object({
  currentPassword: z.string().min(1, "Enter your current password.").max(200),
  newPassword: z.string().min(12, "Use at least 12 characters.").max(200),
});

export const POST = route(
  null,
  async ({ req, auth, meta }) => {
    const input = await readJson(req, body);
    await changePassword(auth.user, auth.sessionId, input.currentPassword, input.newPassword, meta);
    return { ok: true };
  },
  { allowIncompleteSetup: true },
);
