import "server-only";
import { headers } from "next/headers";
import { env } from "@/server/env";

export type RequestMeta = { ip: string; userAgent: string };

function pickIp(h: Headers): string {
  if (env().TRUST_PROXY) {
    const forwarded = h.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0]!.trim();
    const real = h.get("x-real-ip");
    if (real) return real.trim();
  }
  return "unknown";
}

export function metaFromHeaders(h: Headers): RequestMeta {
  return { ip: pickIp(h), userAgent: (h.get("user-agent") ?? "").slice(0, 300) };
}

export async function requestMeta(): Promise<RequestMeta> {
  return metaFromHeaders(await headers());
}

/**
 * CSRF defence for cookie-authenticated mutations: the browser always sends Origin on
 * cross-origin and same-origin POST/PUT/PATCH/DELETE requests; it must match APP_URL or Host.
 */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) {
    // Non-browser clients (curl) send no Origin; a missing Origin with Sec-Fetch-Site cross-site is rejected.
    const site = req.headers.get("sec-fetch-site");
    return site === null || site === "same-origin" || site === "none";
  }
  try {
    const o = new URL(origin);
    const app = new URL(env().APP_URL);
    if (o.host === app.host) return true;
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    return host !== null && o.host === host;
  } catch {
    return false;
  }
}
