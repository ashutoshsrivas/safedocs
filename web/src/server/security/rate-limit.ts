import "server-only";
import { rateLimited } from "@/server/errors";

/**
 * In-memory sliding-window rate limiter. Suitable for a single EC2 instance; for several
 * app instances behind a load balancer, move this to Redis (same interface).
 */

type Bucket = { hits: number[] };
const buckets = new Map<string, Bucket>();
let lastSweep = Date.now();

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.hits.length === 0 || now - bucket.hits[bucket.hits.length - 1]! > 3_600_000) buckets.delete(key);
  }
}

export type Limit = { name: string; max: number; windowMs: number };

export const LIMITS = {
  login: { name: "login", max: 20, windowMs: 60_000 },
  mfa: { name: "mfa", max: 10, windowMs: 60_000 },
  verify: { name: "verify", max: 60, windowMs: 60_000 },
  verifyFile: { name: "verify-file", max: 20, windowMs: 60_000 },
  api: { name: "api", max: 1200, windowMs: 60_000 },
} satisfies Record<string, Limit>;

/** Returns remaining hits, or throws a 429 AppError when the limit is exceeded. */
export function enforceRateLimit(limit: Limit, key: string): number {
  const now = Date.now();
  sweep(now);
  const id = `${limit.name}:${key}`;
  const bucket = buckets.get(id) ?? { hits: [] };
  bucket.hits = bucket.hits.filter((t) => now - t < limit.windowMs);
  if (bucket.hits.length >= limit.max) {
    buckets.set(id, bucket);
    throw rateLimited();
  }
  bucket.hits.push(now);
  buckets.set(id, bucket);
  return limit.max - bucket.hits.length;
}
