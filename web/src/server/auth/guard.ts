import "server-only";
import { redirect } from "next/navigation";
import { can, type Permission } from "@/lib/constants";
import { getAuth, type AuthContext } from "./session";

/**
 * Server-component guard for staff pages. Redirects to sign-in, and to account setup
 * while a temporary password or required 2FA enrolment is outstanding.
 */
export async function requirePageAuth(options: { allowIncompleteSetup?: boolean } = {}): Promise<AuthContext> {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  if (!auth.secure && !options.allowIncompleteSetup) redirect("/account?setup=1");
  return auth;
}

export function hasPermission(auth: AuthContext, permission: Permission): boolean {
  return can(auth.user.role, permission);
}
