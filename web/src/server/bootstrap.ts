import "server-only";
import { runMigrations } from "@/server/db";
import { env } from "@/server/env";
import { startWorker } from "@/server/jobs/worker";
import { logger } from "@/server/logger";
import { ensureBootstrapAdmin } from "@/server/services/auth";

/** Runs once per server process (from instrumentation.ts). Fails fast on bad configuration. */
export async function bootstrap(): Promise<void> {
  const config = env();
  logger.info("safedocs starting", {
    ledger: config.LEDGER_DRIVER,
    storage: config.STORAGE_DRIVER,
    appUrl: config.APP_URL,
    channel: config.FABRIC_CHANNEL,
  });
  if (config.LEDGER_DRIVER === "dev") {
    logger.warn("LEDGER_DRIVER=dev: documents are NOT anchored on Hyperledger Fabric. Use only for local development.");
  }
  if (config.NODE_ENV === "production" && !config.TRUST_PROXY) {
    logger.warn("TRUST_PROXY=false: client IPs are unknown, so rate limits are shared by all visitors. Set TRUST_PROXY=true behind Caddy/Nginx/ALB.");
  }
  if (config.DB_MIGRATE_ON_START) await runMigrations();
  await ensureBootstrapAdmin();
  if (config.WORKER_ENABLED) startWorker();
}
