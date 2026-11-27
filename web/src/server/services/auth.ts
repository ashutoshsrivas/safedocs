import "server-only";
import { eq, sql } from "drizzle-orm";
import QRCode from "qrcode";
import { db } from "@/server/db";
import { users, type User } from "@/server/db/schema";
import { env } from "@/server/env";
import { AppError, badRequest } from "@/server/errors";
import { logger } from "@/server/logger";
import { dummyPasswordHash, hashPassword, passwordProblems, verifyPassword } from "@/server/auth/password";
import { createSession, destroyUserSessions, type SessionUser } from "@/server/auth/session";
import { generateTotpSecret, otpauthUri, verifyTotp } from "@/server/auth/totp";
import { decryptString, encryptString, signToken, verifyToken } from "@/server/security/crypto";
import type { RequestMeta } from "@/server/security/request";
import { recordAudit } from "./audit";

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const INVALID = () => new AppError("UNAUTHENTICATED", "Email or password is incorrect.");

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function registerFailure(user: User, meta: RequestMeta, action: "auth.login_failed" | "auth.mfa_failed") {
  const failures = user.failedLoginCount + 1;
  const lock = failures >= MAX_FAILURES;
  await db
    .update(users)
    .set({
      failedLoginCount: lock ? 0 : failures,
      lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil,
    })
    .where(eq(users.id, user.id));
  await recordAudit({ actor: user, action, targetType: "user", targetId: user.id, meta });
  if (lock) {
    await recordAudit({ actor: user, action: "auth.locked", targetType: "user", targetId: user.id, meta });
  }
}

function assertNotLocked(user: User) {
  if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
    const minutes = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new AppError(
      "FORBIDDEN",
      `Too many failed attempts. This account is locked for ${minutes} more minute${minutes === 1 ? "" : "s"}.`,
    );
  }
}

async function completeLogin(user: User, meta: RequestMeta) {
  await db
    .update(users)
    .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(users.id, user.id));
  await createSession(user.id, meta);
  await recordAudit({ actor: user, action: "auth.login", targetType: "user", targetId: user.id, meta });
}

export type LoginResult = { status: "ok"; mustChangePassword: boolean } | { status: "mfa"; challenge: string };

export async function login(email: string, password: string, meta: RequestMeta): Promise<LoginResult> {
  const [user] = await db.select().from(users).where(eq(users.email, normalizeEmail(email))).limit(1);
  if (!user) {
    await verifyPassword(password, await dummyPasswordHash());
    throw INVALID();
  }
  assertNotLocked(user);
  if (!(await verifyPassword(password, user.passwordHash))) {
    await registerFailure(user, meta, "auth.login_failed");
    throw INVALID();
  }
  if (!user.isActive) throw new AppError("FORBIDDEN", "This account is disabled. Contact an administrator.");

  if (user.totpEnabled && user.totpSecretEnc) {
    return { status: "mfa", challenge: signToken({ uid: user.id, purpose: "mfa" }, 300) };
  }
  await completeLogin(user, meta);
  return { status: "ok", mustChangePassword: user.mustChangePassword };
}

export async function loginWithMfa(challenge: string, code: string, meta: RequestMeta): Promise<{ mustChangePassword: boolean }> {
  const payload = verifyToken<{ uid: string; purpose: string }>(challenge);
  if (!payload || payload.purpose !== "mfa") {
    throw new AppError("UNAUTHENTICATED", "Your sign-in attempt expired. Enter your password again.");
  }
  const [user] = await db.select().from(users).where(eq(users.id, payload.uid)).limit(1);
  if (!user || !user.isActive || !user.totpSecretEnc) throw INVALID();
  assertNotLocked(user);

  const step = verifyTotp(decryptString(user.totpSecretEnc, "totp"), code, user.totpLastStep);
  if (step === null) {
    await registerFailure(user, meta, "auth.mfa_failed");
    throw new AppError("UNAUTHENTICATED", "That code is not valid. Use the current 6-digit code from your app.");
  }
  await db.update(users).set({ totpLastStep: step }).where(eq(users.id, user.id));
  await completeLogin(user, meta);
  return { mustChangePassword: user.mustChangePassword };
}

export async function changePassword(
  actor: SessionUser,
  sessionId: string,
  currentPassword: string,
  newPassword: string,
  meta: RequestMeta,
): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  if (!user) throw INVALID();
  if (!(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new AppError("BAD_REQUEST", "Your current password is incorrect.");
  }
  const problems = passwordProblems(newPassword, user.email);
  if (problems.length) throw badRequest(problems.join(" "));
  if (await verifyPassword(newPassword, user.passwordHash)) throw badRequest("Choose a password you have not used here.");

  await db
    .update(users)
    .set({ passwordHash: await hashPassword(newPassword), mustChangePassword: false, passwordChangedAt: new Date() })
    .where(eq(users.id, user.id));
  await destroyUserSessions(user.id, sessionId);
  await recordAudit({ actor, action: "account.password_changed", targetType: "user", targetId: user.id, meta });
}

export async function beginTotpEnrollment(actor: SessionUser): Promise<{ secret: string; uri: string; qrSvg: string }> {
  const [user] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  if (!user) throw INVALID();
  if (user.totpEnabled) throw badRequest("Two-factor sign-in is already on.");
  const secret = generateTotpSecret();
  await db.update(users).set({ totpSecretEnc: encryptString(secret, "totp") }).where(eq(users.id, user.id));
  const uri = otpauthUri(secret, user.email, `SafeDocs ${env().INSTITUTION_SHORT_NAME}`);
  const qrSvg = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { secret, uri, qrSvg };
}

export async function confirmTotpEnrollment(actor: SessionUser, code: string, meta: RequestMeta): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  if (!user?.totpSecretEnc) throw badRequest("Start two-factor setup again.");
  const step = verifyTotp(decryptString(user.totpSecretEnc, "totp"), code, null);
  if (step === null) throw badRequest("That code is not valid. Check the time on your phone and try the current code.");
  await db.update(users).set({ totpEnabled: true, totpLastStep: step }).where(eq(users.id, user.id));
  await recordAudit({ actor, action: "account.mfa_enabled", targetType: "user", targetId: user.id, meta });
}

export async function disableTotp(actor: SessionUser, password: string, meta: RequestMeta): Promise<void> {
  const [user] = await db.select().from(users).where(eq(users.id, actor.id)).limit(1);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw badRequest("Your password is incorrect.");
  }
  await db
    .update(users)
    .set({ totpEnabled: false, totpSecretEnc: null, totpLastStep: null })
    .where(eq(users.id, user.id));
  await recordAudit({ actor, action: "account.mfa_disabled", targetType: "user", targetId: user.id, meta });
}

/** On first start, create the initial administrator from BOOTSTRAP_ADMIN_* when no users exist. */
export async function ensureBootstrapAdmin(): Promise<void> {
  const config = env();
  const [{ total }] = (await db.select({ total: sql<number>`count(*)::int` }).from(users)) as [{ total: number }];
  if (total > 0) return;
  if (!config.BOOTSTRAP_ADMIN_EMAIL || !config.BOOTSTRAP_ADMIN_PASSWORD) {
    logger.warn("no users exist; set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD to create the first administrator");
    return;
  }
  await db
    .insert(users)
    .values({
      email: normalizeEmail(config.BOOTSTRAP_ADMIN_EMAIL),
      name: config.BOOTSTRAP_ADMIN_NAME,
      passwordHash: await hashPassword(config.BOOTSTRAP_ADMIN_PASSWORD),
      role: "SUPER_ADMIN",
      mustChangePassword: true,
    })
    .onConflictDoNothing();
  logger.info("bootstrap administrator created; they must change the password at first sign-in", {
    email: normalizeEmail(config.BOOTSTRAP_ADMIN_EMAIL),
  });
}
