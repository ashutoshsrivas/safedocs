import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError, type ZodType } from "zod";
import { can, type Permission } from "@/lib/constants";
import { getAuth, type AuthContext } from "@/server/auth/session";
import { AppError, badRequest, forbidden, tooLarge, unauthenticated } from "@/server/errors";
import { LedgerError } from "@/server/ledger/types";
import { logger } from "@/server/logger";
import { enforceRateLimit, LIMITS, type Limit } from "@/server/security/rate-limit";
import { isSameOrigin, metaFromHeaders, type RequestMeta } from "@/server/security/request";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

type Params = Record<string, string>;
type NextContext<P> = { params: Promise<P> };

export type PublicContext<P> = { req: NextRequest; params: P; auth: AuthContext | null; meta: RequestMeta };
export type AuthedContext<P> = PublicContext<P> & { auth: AuthContext };

type RouteOptions = {
  /** Allow users who still have to change their password / enrol 2FA (account endpoints). */
  allowIncompleteSetup?: boolean;
  rateLimit?: Limit;
};

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: { code: err.code, message: err.message, details: err.details } },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_FAILED",
          message: err.issues[0]?.message ?? "Some fields are invalid.",
          details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
      { status: 422 },
    );
  }
  if (err instanceof LedgerError) {
    const status = err.transient ? 503 : err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 409;
    logger.warn("ledger error in request", { code: err.code, message: err.message });
    return NextResponse.json(
      {
        error: {
          code: err.transient ? "LEDGER_UNAVAILABLE" : `LEDGER_${err.code}`,
          message: err.transient ? "The blockchain network is not reachable right now. Try again shortly." : err.message,
        },
      },
      { status },
    );
  }
  logger.error("unhandled request error", { err });
  return NextResponse.json({ error: { code: "INTERNAL", message: "Something went wrong on the server." } }, { status: 500 });
}

async function prepare(req: NextRequest, rateLimit: Limit | undefined) {
  const meta = metaFromHeaders(req.headers);
  if (MUTATING.has(req.method) && !isSameOrigin(req)) throw forbidden("Cross-site request blocked.");
  enforceRateLimit(rateLimit ?? LIMITS.api, meta.ip);
  return meta;
}

function finish(result: unknown): Response {
  if (result instanceof Response) return result;
  return NextResponse.json(result ?? { ok: true });
}

/** Route handler for signed-in users holding `permission` (or any signed-in user when null). */
export function route<P extends Params = Params>(
  permission: Permission | null,
  fn: (ctx: AuthedContext<P>) => Promise<unknown>,
  options: RouteOptions = {},
) {
  return async (req: NextRequest, context: NextContext<P>): Promise<Response> => {
    try {
      const meta = await prepare(req, options.rateLimit);
      const auth = await getAuth();
      if (!auth) throw unauthenticated();
      if (!auth.secure && !options.allowIncompleteSetup) {
        throw forbidden("Finish securing your account (new password or two-factor sign-in) first.");
      }
      if (permission && !can(auth.user.role, permission)) throw forbidden();
      const params = ((await context?.params) ?? {}) as P;
      return finish(await fn({ req, params, auth, meta }));
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Route handler reachable without signing in (verification, login). */
export function publicRoute<P extends Params = Params>(
  fn: (ctx: PublicContext<P>) => Promise<unknown>,
  options: Pick<RouteOptions, "rateLimit"> = {},
) {
  return async (req: NextRequest, context: NextContext<P>): Promise<Response> => {
    try {
      const meta = await prepare(req, options.rateLimit);
      const auth = await getAuth().catch(() => null);
      const params = ((await context?.params) ?? {}) as P;
      return finish(await fn({ req, params, auth, meta }));
    } catch (err) {
      return errorResponse(err);
    }
  };
}

/** Parse and validate a JSON body (max 2 MB). */
export async function readJson<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > 2 * 1024 * 1024) throw tooLarge("Request body is too large.");
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw badRequest("Request body must be valid JSON.");
  }
  return schema.parse(body);
}

export function searchParams(req: NextRequest): URLSearchParams {
  return req.nextUrl.searchParams;
}

export function pageParams(req: NextRequest, defaultSize = 25): { page: number; pageSize: number } {
  const sp = req.nextUrl.searchParams;
  const page = Math.max(1, Math.min(100_000, Number(sp.get("page")) || 1));
  const pageSize = Math.max(1, Math.min(200, Number(sp.get("pageSize")) || defaultSize));
  return { page, pageSize };
}
