import { destroyCurrentSession } from "@/server/auth/session";
import { publicRoute } from "@/server/http/route";
import { recordAudit } from "@/server/services/audit";

export const POST = publicRoute(async ({ auth, meta }) => {
  if (auth) await recordAudit({ actor: auth.user, action: "auth.logout", targetType: "user", targetId: auth.user.id, meta });
  await destroyCurrentSession();
  return { ok: true };
});
