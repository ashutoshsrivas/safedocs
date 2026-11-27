import type { Metadata } from "next";
import Link from "next/link";
import { PenTool } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { Badge, EmptyState, PageHeader } from "@/components/ui/primitives";
import { DOCUMENT_KIND_LABELS } from "@/lib/constants";
import { formatDate, pluralize } from "@/lib/utils";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { env } from "@/server/env";
import { listTemplates } from "@/server/services/templates";
import { NewTemplateButton, TemplateCardActions, Thumb } from "./template-actions";

export const metadata: Metadata = { title: "Templates" };

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ archived?: string }> }) {
  const auth = await requirePageAuth();
  const { archived } = await searchParams;
  const showArchived = archived === "1";
  const canEdit = hasPermission(auth, "templates:write");
  const templates = await listTemplates({ includeArchived: showArchived });
  const config = env();
  const institution = { name: config.INSTITUTION_NAME, address: config.INSTITUTION_ADDRESS };

  return (
    <PageContainer>
      <PageHeader
        title="Templates"
        description="Layouts for generated marksheets and degrees. Each save creates a new version; issued documents keep the version they were made with."
        actions={canEdit ? <NewTemplateButton institution={institution} /> : null}
      />
      <div className="mb-4 flex gap-3 text-[0.8125rem]">
        <Link href="/templates" className={!showArchived ? "font-semibold text-ink-900" : "text-muted hover:text-ink-800"}>
          In use
        </Link>
        <Link href="/templates?archived=1" className={showArchived ? "font-semibold text-ink-900" : "text-muted hover:text-ink-800"}>
          Including archived
        </Link>
      </div>

      {templates.length === 0 ? (
        <div className="rounded-lg border border-line bg-surface">
          <EmptyState
            icon={<PenTool className="size-8" />}
            title="No templates yet"
            description="Create one from a ready-made degree or marksheet layout, or place fields over your existing certificate artwork."
            action={canEdit ? <NewTemplateButton institution={institution} /> : null}
          />
        </div>
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {templates.map((t) => {
            const landscape = t.definition.page.orientation === "landscape";
            return (
              <li key={t.id} className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface">
                <Link href={`/templates/${t.id}`} className="flex h-56 items-center justify-center bg-canvas p-4 hover:bg-ink-50" aria-label={`Open ${t.name}`}>
                  <Thumb definition={t.definition} width={landscape ? 260 : 150} institution={institution} />
                </Link>
                <div className="flex flex-1 flex-col border-t border-line px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <Link href={`/templates/${t.id}`} className="font-medium text-ink-900 hover:underline">
                      {t.name}
                    </Link>
                    {t.isArchived ? <Badge>Archived</Badge> : <Badge tone="ink">{DOCUMENT_KIND_LABELS[t.kind]}</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    Version {t.version}, updated {formatDate(t.updatedAt)}. Used in {pluralize(t.usage, "batch", "batches")}.
                  </p>
                  {canEdit ? (
                    <div className="mt-2 -ml-2">
                      <TemplateCardActions id={t.id} archived={t.isArchived} />
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </PageContainer>
  );
}
