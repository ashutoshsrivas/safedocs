import { NextResponse } from "next/server";
import { env } from "@/server/env";

/** Short link printed in QR codes: /v/<id> → /verify/<id> (built from APP_URL, never the Host header). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const clean = decodeURIComponent(id).trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
  return NextResponse.redirect(new URL(`/verify/${clean}`, env().APP_URL), 308);
}
