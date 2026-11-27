import "server-only";
import { z } from "zod";
import { ROLES, type Role } from "@/lib/constants";

/**
 * Validated server configuration. Read lazily (never at import time) so `next build`
 * works without secrets. Errors list variable names only, never values.
 */

const bool = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((v) => v === "true" || v === "1" || v === "yes");

const base64Key32 = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "must be 32 random bytes, base64 encoded (openssl rand -base64 32)");

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

    /** Public base URL embedded in QR codes and verification links, e.g. https://verify.geu.ac.in */
    APP_URL: z.url().transform((v) => v.replace(/\/+$/, "")),

    DATABASE_URL: z.string().min(1),
    DATABASE_SSL: bool.default(false),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
    DB_MIGRATE_ON_START: bool.default(true),

    /** HMAC key for session-related signatures. */
    SESSION_SECRET: z.string().min(32, "must be at least 32 characters"),
    /** AES-256-GCM key for files at rest and TOTP secrets. */
    STORAGE_ENCRYPTION_KEY: base64Key32,
    /** HMAC key for privacy-preserving subject references written on-chain. Never change after go-live. */
    HASH_PEPPER: z.string().min(32, "must be at least 32 characters"),

    SESSION_TTL_HOURS: z.coerce.number().min(1).max(24 * 14).default(12),
    SESSION_IDLE_MINUTES: z.coerce.number().min(5).max(24 * 60).default(60),
    MFA_REQUIRED_ROLES: z
      .string()
      .default("")
      .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean))
      .pipe(z.array(z.enum(ROLES))),

    BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
    BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).optional(),
    BOOTSTRAP_ADMIN_NAME: z.string().default("Administrator"),

    /** Trust X-Forwarded-For / X-Real-IP from the reverse proxy (Caddy/Nginx/ALB). */
    TRUST_PROXY: bool.default(false),

    STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
    STORAGE_LOCAL_DIR: z.string().default("./.data/files"),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_PREFIX: z.string().default("safedocs/"),
    S3_ENDPOINT: z.url().optional(),

    LEDGER_DRIVER: z.enum(["fabric", "dev"]).default("fabric"),
    DEV_LEDGER_FILE: z.string().default("./.data/dev-ledger.json"),
    /** Explicit opt-in to run the development ledger with NODE_ENV=production (local smoke tests only). */
    ALLOW_DEV_LEDGER_IN_PRODUCTION: bool.default(false),

    FABRIC_MSP_ID: z.string().default("GraphicEraMSP"),
    FABRIC_CHANNEL: z.string().default("safedocs"),
    FABRIC_CHAINCODE: z.string().default("safedocs"),
    /** Comma list of peer endpoints: host:port or host:port#tlsHostOverride */
    FABRIC_PEERS: z.string().default("peer0.geu.safedocs.internal:7051,peer1.geu.safedocs.internal:8051"),
    FABRIC_CERT_PATH: z.string().optional(),
    FABRIC_KEY_PATH: z.string().optional(),
    FABRIC_TLS_CA_PATH: z.string().optional(),
    FABRIC_EVALUATE_TIMEOUT_MS: z.coerce.number().int().min(500).default(8000),
    FABRIC_ENDORSE_TIMEOUT_MS: z.coerce.number().int().min(1000).default(20000),
    FABRIC_SUBMIT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10000),
    FABRIC_COMMIT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60000),

    INSTITUTION_NAME: z.string().default("Graphic Era (Deemed to be University)"),
    INSTITUTION_SHORT_NAME: z.string().default("Graphic Era"),
    INSTITUTION_ADDRESS: z.string().default("Dehradun, Uttarakhand, India"),
    DOC_ID_PREFIX: z
      .string()
      .regex(/^[A-Z0-9]{2,8}$/, "2–8 uppercase letters or digits")
      .default("GEU"),
    /** Show the stored PDF on the public verification page. */
    VERIFY_SHOW_DOCUMENT: bool.default(true),

    WORKER_ENABLED: bool.default(true),
    WORKER_POLL_MS: z.coerce.number().int().min(250).default(2000),
    MAX_UPLOAD_MB: z.coerce.number().min(1).max(100).default(20),
  })
  .superRefine((env, ctx) => {
    if (env.LEDGER_DRIVER === "fabric") {
      for (const key of ["FABRIC_CERT_PATH", "FABRIC_KEY_PATH", "FABRIC_TLS_CA_PATH"] as const) {
        if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: "required when LEDGER_DRIVER=fabric" });
      }
    }
    if (env.STORAGE_DRIVER === "s3") {
      for (const key of ["S3_BUCKET", "S3_REGION"] as const) {
        if (!env[key]) ctx.addIssue({ code: "custom", path: [key], message: "required when STORAGE_DRIVER=s3" });
      }
    }
    if (env.NODE_ENV === "production") {
      if (env.LEDGER_DRIVER === "dev" && !env.ALLOW_DEV_LEDGER_IN_PRODUCTION) {
        ctx.addIssue({
          code: "custom",
          path: ["LEDGER_DRIVER"],
          message: "the development ledger is not a blockchain and cannot be used in production",
        });
      }
      if (!env.APP_URL.startsWith("https://") && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(env.APP_URL)) {
        ctx.addIssue({ code: "custom", path: ["APP_URL"], message: "must use https:// in production" });
      }
    }
  });

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  // A blank line in an env file (KEY=) means "not set": fall back to the default or treat
  // optional values as absent, instead of failing validation on an empty string.
  const raw = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined && value.trim() !== ""));
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new Error(`Invalid SafeDocs configuration:\n${problems}`);
  }
  cached = parsed.data;
  return cached;
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}

export function mfaRequiredFor(role: Role): boolean {
  return env().MFA_REQUIRED_ROLES.includes(role);
}

export function verifyUrl(documentId: string): string {
  return `${env().APP_URL}/v/${encodeURIComponent(documentId)}`;
}
