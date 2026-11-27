import "server-only";
import { env } from "@/server/env";
import { DevLedger } from "./dev";
import { FabricLedger } from "./fabric";
import type { Ledger } from "./types";

export * from "./types";

const globalForLedger = globalThis as unknown as { __safedocsLedger?: Ledger };

/** Process-wide ledger client (Fabric Gateway in production). */
export function ledger(): Ledger {
  if (!globalForLedger.__safedocsLedger) {
    const config = env();
    globalForLedger.__safedocsLedger = config.LEDGER_DRIVER === "fabric" ? new FabricLedger(config) : new DevLedger(config);
  }
  return globalForLedger.__safedocsLedger;
}
