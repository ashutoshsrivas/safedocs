import "server-only";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { Role } from "@/lib/constants";
import { db } from "@/server/db";
import { users } from "@/server/db/schema";
import { badRequest, conflict, notFound } from "@/server/errors";
import { generateTemporaryPassword, hashPassword } from "@/server/auth/password";
import { destroyUserSessions, type SessionUser } from "@/server/auth/session";
import type { RequestMeta } from "@/server/security/request";
import { recordAudit } from "./audit";
import { normalizeEmail } from "./auth";

export type UserSummary = {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
  totpEnabled: boolean;
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
};

const summaryColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  isActive: users.isActive,
  totpEnabled: users.totpEnabled,
  mustChangePassword: users.mustChangePassword,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
};

export async function listUsers(): Promise<UserSummary[]> {
  return db.select(summaryColumns).from(users).orderBy(asc(users.name));
}

export async function createUser(
  actor: SessionUser,
  input: { email: string; name: string; role: Role },
  meta: RequestMeta,
): Promise<{ user: UserSummary; temporaryPassword: string }> {
  const email = normalizeEmail(input.email);
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing) throw conflict("A user with this email already exists.");
  const temporaryPassword = generateTemporaryPassword();
  const [user] = await db
    .insert(users)
    .values({
      email,
      name: input.name.trim(),
      role: input.role,
      passwordHash: await hashPassword(temporaryPassword),
      mustChangePassword: true,
    })
    .returning(summaryColumns);
  await recordAudit({ actor, action: "user.created", targetType: "user", targetId: user!.id, details: { email, role: input.role }, meta });
  return { user: user!, temporaryPassword };
}

async function countActiveAdmins(excludingId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(users)
    .where(and(eq(users.role, "SUPER_ADMIN"), eq(users.isActive, true), ne(users.id, excludingId)));
  return row?.n ?? 0;
}

export async function updateUser(
  actor: SessionUser,
  id: string,
  input: { name?: string; role?: Role; isActive?: boolean },
  meta: RequestMeta,
): Promise<UserSummary> {
  const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  if (!target) throw notFound("User not found.");
  const demoting = input.role !== undefined && input.role !== "SUPER_ADMIN" && target.role === "SUPER_ADMIN";
  const disabling = input.isActive === false && target.isActive;
  if ((demoting || disabling) && target.role === "SUPER_ADMIN" && (await countActiveAdmins(id)) === 0) {
    throw badRequest("Keep at least one active administrator.");
  }
  if (id === actor.id && (demoting || disabling)) throw badRequest("You cannot remove your own administrator access.");

  const [updated] = await db
    .update(users)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.role !== undefined ? { role: input.role } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
    })
    .where(eq(users.id, id))
    .returning(summaryColumns);
  if (disabling || input.role !== undefined) await destroyUserSessions(id);
  await recordAudit({ actor, action: "user.updated", targetType: "user", targetId: id, details: input, meta });
  return updated!;
}

export async function resetUserPassword(actor: SessionUser, id: string, meta: RequestMeta): Promise<string> {
  const temporaryPassword = generateTemporaryPassword();
  const result = await db
    .update(users)
    .set({
      passwordHash: await hashPassword(temporaryPassword),
      mustChangePassword: true,
      failedLoginCount: 0,
      lockedUntil: null,
      passwordChangedAt: new Date(),
    })
    .where(eq(users.id, id))
    .returning({ id: users.id });
  if (result.length === 0) throw notFound("User not found.");
  await destroyUserSessions(id);
  await recordAudit({ actor, action: "user.password_reset", targetType: "user", targetId: id, meta });
  return temporaryPassword;
}

export async function resetUserMfa(actor: SessionUser, id: string, meta: RequestMeta): Promise<void> {
  const result = await db
    .update(users)
    .set({ totpEnabled: false, totpSecretEnc: null, totpLastStep: null })
    .where(eq(users.id, id))
    .returning({ id: users.id });
  if (result.length === 0) throw notFound("User not found.");
  await destroyUserSessions(id);
  await recordAudit({ actor, action: "user.mfa_reset", targetType: "user", targetId: id, meta });
}
