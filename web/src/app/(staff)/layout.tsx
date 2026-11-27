import { Shell } from "@/components/layout/shell";
import { getAuth } from "@/server/auth/session";
import { env } from "@/server/env";
import { redirect } from "next/navigation";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  const config = env();
  return (
    <Shell
      user={{ name: auth.user.name, email: auth.user.email, role: auth.user.role }}
      institution={config.INSTITUTION_SHORT_NAME}
      devLedger={config.LEDGER_DRIVER === "dev"}
    >
      {children}
    </Shell>
  );
}
