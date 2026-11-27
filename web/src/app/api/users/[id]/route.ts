import { z } from "zod";
import { ROLES } from "@/lib/constants";
import { readJson, route } from "@/server/http/route";
import { resetUserMfa, resetUserPassword, updateUser } from "@/server/services/users";

const patch = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(ROLES).optional(),
  isActive: z.boolean().optional(),
});

const action = z.object({ action: z.enum(["reset-password", "reset-mfa"]) });

const idSchema = z.uuid();

export const PATCH = route<{ id: string }>("users:manage", async ({ req, params, auth, meta }) => {
  const input = await readJson(req, patch);
  return { user: await updateUser(auth.user, idSchema.parse(params.id), input, meta) };
});

export const POST = route<{ id: string }>("users:manage", async ({ req, params, auth, meta }) => {
  const { action: kind } = await readJson(req, action);
  const id = idSchema.parse(params.id);
  if (kind === "reset-password") return { temporaryPassword: await resetUserPassword(auth.user, id, meta) };
  await resetUserMfa(auth.user, id, meta);
  return { ok: true };
});
