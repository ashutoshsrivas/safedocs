import type { Metadata } from "next";
import Link from "next/link";
import { Boxes } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { BatchStateBadge } from "@/components/status";
import { EmptyState, PageHeader, Pagination, Panel, Progress, Table, Td, Th } from "@/components/ui/primitives";
import { DOCUMENT_KIND_LABELS, DOCUMENT_SOURCES, type DocumentSource } from "@/lib/constants";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { requirePageAuth } from "@/server/auth/guard";
import { listBatches } from "@/server/services/batches";

export const metadata: Metadata = { title: "Batches" };

export default async function BatchesPage({ searchParams }: { searchParams: Promise<{ page?: string; source?: string }> }) {
  await requirePageAuth();
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const source = DOCUMENT_SOURCES.includes(sp.source as DocumentSource) ? (sp.source as DocumentSource) : undefined;
  const pageSize = 25;
  const { items, total } = await listBatches({ page, pageSize, source });
  const href = (p: number) => `/batches?${new URLSearchParams({ ...(source ? { source } : {}), page: String(p) })}`;

  const filters = [
    { label: "All", value: undefined },
    { label: "Generated", value: "GENERATED" as const },
    { label: "Uploaded scans", value: "UPLOADED" as const },
  ];

  return (
    <PageContainer>
      <PageHeader title="Batches" description="Every generation run and every set of uploaded scans, with its progress onto the blockchain." />
      <div className="mb-4 flex gap-3 text-[0.8125rem]">
        {filters.map((f) => (
          <Link key={f.label} href={f.value ? `/batches?source=${f.value}` : "/batches"} className={source === f.value ? "font-semibold text-ink-900" : "text-muted hover:text-ink-800"}>
            {f.label}
          </Link>
        ))}
      </div>
      <Panel>
        {items.length === 0 ? (
          <EmptyState icon={<Boxes className="size-8" />} title="No batches" description="Batches appear here when you generate documents or upload scans." />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Batch</Th>
                  <Th className="hidden lg:table-cell">Template</Th>
                  <Th className="hidden md:table-cell">Created by</Th>
                  <Th className="w-48">On blockchain</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {items.map((b) => (
                  <tr key={b.id} className="hover:bg-ink-50/40">
                    <Td>
                      <Link href={`/batches/${b.id}`} className="font-medium text-ink-800 hover:underline">
                        {b.name}
                      </Link>
                      <p className="text-xs text-muted">
                        {DOCUMENT_KIND_LABELS[b.kind]}, {b.source === "GENERATED" ? "generated" : "uploaded scans"}
                      </p>
                    </Td>
                    <Td className="hidden text-muted lg:table-cell">{b.templateName ? `${b.templateName} v${b.templateVersion}` : "—"}</Td>
                    <Td className="hidden md:table-cell">
                      <p>{b.createdByName ?? "—"}</p>
                      <p className="text-xs text-muted">{formatDateTime(b.createdAt)}</p>
                    </Td>
                    <Td>
                      <Progress value={b.counts.ANCHORED} max={b.counts.total} />
                      <p className="tabular mt-1 text-xs text-muted">
                        {formatNumber(b.counts.ANCHORED)} of {formatNumber(b.counts.total)}
                        {b.counts.FAILED ? <span className="text-void-600">, {b.counts.FAILED} failed</span> : null}
                      </p>
                    </Td>
                    <Td>
                      <BatchStateBadge state={b.state} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={pageSize} total={total} href={href} />
          </>
        )}
      </Panel>
    </PageContainer>
  );
}
