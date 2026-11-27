import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page";
import { PageHeader } from "@/components/ui/primitives";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { env } from "@/server/env";
import { listTemplates } from "@/server/services/templates";
import { NoAccess } from "@/components/no-access";
import { IssueFlow } from "./issue-flow";

export const metadata: Metadata = { title: "Generate documents" };

export default async function IssuePage({ searchParams }: { searchParams: Promise<{ template?: string }> }) {
  const auth = await requirePageAuth();
  if (!hasPermission(auth, "documents:issue")) return <NoAccess />;
  const [{ template }, templates] = await Promise.all([searchParams, listTemplates()]);
  const config = env();
  return (
    <PageContainer className="max-w-5xl">
      <PageHeader
        title="Generate documents"
        description="Fill a template with student data. Each document gets a unique ID and verification QR, is stored encrypted, and is registered on the blockchain."
      />
      <IssueFlow
        templates={templates.map((t) => ({ id: t.id, name: t.name, kind: t.kind, version: t.version, definition: t.definition }))}
        institution={{ name: config.INSTITUTION_NAME, address: config.INSTITUTION_ADDRESS }}
        initialTemplateId={template}
      />
    </PageContainer>
  );
}
