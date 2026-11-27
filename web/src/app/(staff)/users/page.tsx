import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page";
import { NoAccess } from "@/components/no-access";
import { PageHeader, Panel } from "@/components/ui/primitives";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { listUsers } from "@/server/services/users";
import { UsersManager } from "./users-manager";

export const metadata: Metadata = { title: "Users" };

export default async function UsersPage() {
  const auth = await requirePageAuth();
  if (!hasPermission(auth, "users:manage")) return <NoAccess />;
  const users = await listUsers();
  return (
    <PageContainer>
      <PageHeader title="Users" description="Staff who can sign in to SafeDocs. Changing a role or disabling someone signs them out immediately." />
      <Panel>
        <UsersManager
          currentUserId={auth.user.id}
          users={users.map((u) => ({ ...u, lastLoginAt: u.lastLoginAt?.toISOString() ?? null }))}
        />
      </Panel>
    </PageContainer>
  );
}
