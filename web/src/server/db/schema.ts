import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import {
  DOCUMENT_KINDS,
  DOCUMENT_SOURCES,
  DOCUMENT_STATUSES,
  PIPELINE_STATUSES,
  ROLES,
} from "../../lib/constants";
import type { TemplateDefinition } from "../../lib/template/schema";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const userRole = pgEnum("user_role", ROLES);
export const documentKind = pgEnum("document_kind", DOCUMENT_KINDS);
export const documentSource = pgEnum("document_source", DOCUMENT_SOURCES);
export const documentStatus = pgEnum("document_status", DOCUMENT_STATUSES);
export const pipelineStatus = pgEnum("pipeline_status", PIPELINE_STATUSES);
export const assetKind = pgEnum("asset_kind", ["IMAGE", "FONT"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull().default("VIEWER"),
  isActive: boolean("is_active").notNull().default(true),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  totpSecretEnc: text("totp_secret_enc"),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  failedLoginCount: integer("failed_login_count").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  passwordChangedAt: timestamp("password_changed_at", { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
});

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the opaque session token; the token itself is never stored. */
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const assets = pgTable("assets", {
  id: uuid("id").primaryKey().defaultRandom(),
  kind: assetKind("kind").notNull(),
  name: text("name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  data: bytea("data").notNull(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const templates = pgTable(
  "templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    kind: documentKind("kind").notNull(),
    version: integer("version").notNull().default(1),
    definition: jsonb("definition").$type<TemplateDefinition>().notNull(),
    isArchived: boolean("is_archived").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("templates_kind_idx").on(t.kind)],
);

/** Immutable snapshot of every saved template version; issued documents point at one. */
export const templateVersions = pgTable(
  "template_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => templates.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    definition: jsonb("definition").$type<TemplateDefinition>().notNull(),
    definitionHash: text("definition_hash").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("template_versions_unique").on(t.templateId, t.version)],
);

export const batches = pgTable(
  "batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    kind: documentKind("kind").notNull(),
    source: documentSource("source").notNull(),
    templateId: uuid("template_id").references(() => templates.id, { onDelete: "set null" }),
    templateVersion: integer("template_version"),
    issueDate: text("issue_date").notNull(),
    notes: text("notes").notNull().default(""),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("batches_created_idx").on(t.createdAt)],
);

export type DocumentData = {
  fields: Record<string, string>;
  subjects: Record<string, string>[];
};

export type DocumentMetadata = {
  v: 1;
  id: string;
  kind: string;
  source: string;
  institution: string;
  issueDate: string;
  student: { name: string; enrollmentNo: string };
  fields: Record<string, string>;
  subjects: Record<string, string>[];
  template: { id: string; version: string; definitionHash: string } | null;
};

export const documents = pgTable(
  "documents",
  {
    /** Public document ID (also the on-chain key), e.g. GEU-DEG-7K3M-9Q2X-H4PZ-R7TA */
    id: text("id").primaryKey(),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => batches.id, { onDelete: "restrict" }),
    kind: documentKind("kind").notNull(),
    source: documentSource("source").notNull(),
    templateId: uuid("template_id").references(() => templates.id, { onDelete: "set null" }),
    templateVersion: integer("template_version"),

    studentName: text("student_name").notNull(),
    enrollmentNo: text("enrollment_no").notNull(),
    program: text("program"),
    issueDate: text("issue_date").notNull(),
    data: jsonb("data").$type<DocumentData>().notNull(),

    /** Canonical metadata whose SHA-256 is anchored on-chain. */
    metadata: jsonb("metadata").$type<DocumentMetadata>().notNull(),
    metadataHash: text("metadata_hash").notNull(),
    /** HMAC of the enrollment number (privacy-preserving link between a student's documents). */
    subjectRef: text("subject_ref").notNull(),

    fileKey: text("file_key"),
    fileHash: text("file_hash"),
    fileSize: integer("file_size"),
    originalFilename: text("original_filename"),

    pipelineStatus: pipelineStatus("pipeline_status").notNull().default("QUEUED"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lockedAt: timestamp("locked_at", { withTimezone: true }),

    status: documentStatus("status").notNull().default("ACTIVE"),
    txId: text("tx_id"),
    blockNumber: bigint("block_number", { mode: "number" }),
    anchoredAt: timestamp("anchored_at", { withTimezone: true }),
    supersedes: text("supersedes"),

    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedReason: text("revoked_reason"),
    revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
    revokeTxId: text("revoke_tx_id"),

    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("documents_batch_idx").on(t.batchId),
    index("documents_enrollment_idx").on(t.enrollmentNo),
    index("documents_created_idx").on(t.createdAt),
    index("documents_pipeline_idx").on(t.pipelineStatus, t.nextAttemptAt),
    uniqueIndex("documents_file_hash_unique").on(t.fileHash).where(sql`${t.fileHash} is not null`),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    actorEmail: text("actor_email"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_created_idx").on(t.createdAt),
    index("audit_actor_idx").on(t.actorId),
    index("audit_action_idx").on(t.action),
  ],
);

export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type Asset = typeof assets.$inferSelect;
export type Template = typeof templates.$inferSelect;
export type TemplateVersion = typeof templateVersions.$inferSelect;
export type Batch = typeof batches.$inferSelect;
export type DocumentRow = typeof documents.$inferSelect;
export type NewDocumentRow = typeof documents.$inferInsert;
export type AuditLog = typeof auditLogs.$inferSelect;
