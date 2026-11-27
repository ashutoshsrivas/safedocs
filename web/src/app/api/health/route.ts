import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/server/db";
import { ledger } from "@/server/ledger";

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);
}

/** Liveness/readiness for load balancers and uptime monitors. Reveals no configuration. */
export async function GET() {
  const [database, chain] = await Promise.all([
    withTimeout(db.execute(sql`select 1`), 3000)
      .then(() => "ok" as const)
      .catch(() => "down" as const),
    withTimeout(ledger().ping(), 5000)
      .then(() => "ok" as const)
      .catch(() => "down" as const),
  ]);
  const healthy = database === "ok" && chain === "ok";
  return NextResponse.json(
    { status: healthy ? "ok" : "degraded", database, ledger: chain, time: new Date().toISOString() },
    { status: database === "ok" ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
