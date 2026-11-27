import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { and, eq, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/server/db";
import { sessions, users, type User } from "@/server/db/schema";
import { env, isProduction, mfaRequiredFor } from "@/server/env";
import { logger } from "@/server/logger";
import { randomToken, sha256Hex } from "@/server/security/crypto";
import type { RequestMeta } from "@/server/security/request";

export type SessionUser = Pick<User, "id" | "email" | "name" | "role" | "mustChangePassword" | "totpEnabled">;

export type AuthContext = {
  user: SessionUser;
  sessionId: string;
  /** False until the user has changed a temporary password and enrolled 2FA where required. */
  secure: boolean;
};

export function sessionCookieName(): string {
  return isProduction() ? "__Host-sd_session" : "sd_session";
}

export async function createSession(userId: string, meta: RequestMeta): Promise<void> {
  const config = env();
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 3_600_000);
  await db.insert(sessions).values({
    id: sha256Hex(token),
    userId,
    expiresAt,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  (await cookies()).set(sessionCookieName(), token, {
    httpOnly: true,
    secure: isProduction(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

/** Resolve the signed-in user for this request (memoised per request). */
export const getAuth = cache(async (): Promise<AuthContext | null> => {
  const token = (await cookies()).get(sessionCookieName())?.value;
  if (!token || token.length > 128) return null;

  const id = sha256Hex(token);
  const [row] = await db
    .select({
      sessionId: sessions.id,
      expiresAt: sessions.expiresAt,
      lastSeenAt: sessions.lastSeenAt,
      user: {
        id: users.id,
        email: users.email,
        name: users.name,
        role: users.role,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        totpEnabled: users.totpEnabled,
      },
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.id, id))
    .limit(1);
  if (!row) return null;

  const now = Date.now();
  const idleLimit = env().SESSION_IDLE_MINUTES * 60_000;
  if (row.expiresAt.getTime() < now || row.lastSeenAt.getTime() + idleLimit < now || !row.user.isActive) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }

  if (now - row.lastSeenAt.getTime() > 60_000) {
    db.update(sessions)
      .set({ lastSeenAt: new Date() })
      .where(eq(sessions.id, id))
      .catch((err) => logger.warn("failed to touch session", { err }));
  }

  const { isActive: _isActive, ...user } = row.user;
  const secure = !user.mustChangePassword && !(mfaRequiredFor(user.role) && !user.totpEnabled);
  return { user, sessionId: row.sessionId, secure };
});

export async function destroyCurrentSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (token) await db.delete(sessions).where(eq(sessions.id, sha256Hex(token)));
  jar.delete(sessionCookieName());
}

/** Sign a user out everywhere (optionally keeping the current session). */
export async function destroyUserSessions(userId: string, keepSessionId?: string): Promise<void> {
  await db
    .delete(sessions)
    .where(keepSessionId ? and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId)) : eq(sessions.userId, userId));
}

export async function purgeExpiredSessions(): Promise<void> {
  const idle = env().SESSION_IDLE_MINUTES;
  await db
    .delete(sessions)
    .where(
      or(lt(sessions.expiresAt, new Date()), lt(sessions.lastSeenAt, sql`now() - make_interval(mins => ${idle})`)),
    );
}
