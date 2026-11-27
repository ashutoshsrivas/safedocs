import "server-only";
import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { db } from "@/server/db";
import { auditLogs } from "@/server/db/schema";
import { logger } from "@/server/logger";
import type { SessionUser } from "@/server/auth/session";
import type { RequestMeta } from "@/server/security/request";

export type AuditAction =
  | "auth.login"
  | "auth.login_failed"
  | "auth.locked"
  | "auth.logout"
  | "auth.mfa_failed"
  | "account.password_changed"
  | "account.mfa_enabled"
  | "account.mfa_disabled"
  | "user.created"
  | "user.updated"
  | "user.password_reset"
  | "user.mfa_reset"
  | "template.created"
  | "template.updated"
  | "template.archived"
  | "template.restored"
  | "asset.uploaded"
  | "batch.created"
  | "document.uploaded"
  | "document.anchored"
  | "document.anchor_failed"
  | "document.revoked"
  | "document.retried"
  | "document.downloaded"
  | "batch.downloaded";

export type AuditInput = {
  actor?: Pick<SessionUser, "id" | "email"> | null;
  action: AuditAction;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
  meta?: RequestMeta;
};

/** Append an audit entry. Never throws: auditing must not break the user's action. */
export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorId: input.actor?.id ?? null,
      actorEmail: input.actor?.email ?? null,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      ip: input.meta?.ip ?? null,
      userAgent: input.meta?.userAgent ?? null,
      details: input.details ?? {},
    });
  } catch (err) {
    logger.error("failed to write audit log", { err, action: input.action });
  }
}

export async function listAudit(opts: { q?: string; action?: string; page: number; pageSize: number }) {
  const filters: SQL[] = [];
  if (opts.action) filters.push(eq(auditLogs.action, opts.action));
  if (opts.q) {
    const term = `%${opts.q}%`;
    filters.push(or(ilike(auditLogs.actorEmail, term), ilike(auditLogs.targetId, term))!);
  }
  const where = filters.length ? and(...filters) : undefined;
  const [rows, [total]] = await Promise.all([
    db
      .select()
      .from(auditLogs)
      .where(where)
      .orderBy(desc(auditLogs.createdAt))
      .limit(opts.pageSize)
      .offset((opts.page - 1) * opts.pageSize),
    db.select({ value: count() }).from(auditLogs).where(where),
  ]);
  return { rows, total: total?.value ?? 0 };
}
