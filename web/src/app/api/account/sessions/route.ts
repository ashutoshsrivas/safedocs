import { destroyUserSessions } from "@/server/auth/session";
import { route } from "@/server/http/route";

/** Sign out of every other browser. */
export const DELETE = route(
  null,
  async ({ auth }) => {
    await destroyUserSessions(auth.user.id, auth.sessionId);
    return { ok: true };
  },
  { allowIncompleteSetup: true },
);
