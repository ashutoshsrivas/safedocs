import type { Metadata } from "next";
import Link from "next/link";
import { FileStack, Search } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { DocumentStatusBadge, PipelineBadge } from "@/components/status";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState, PageHeader, Pagination, Panel, Table, Td, Th } from "@/components/ui/primitives";
import {
  DOCUMENT_KIND_LABELS,
  DOCUMENT_KINDS,
  DOCUMENT_SOURCES,
  DOCUMENT_STATUSES,
  PIPELINE_STATUS_LABELS,
  PIPELINE_STATUSES,
  type DocumentKind,
  type DocumentSource,
  type DocumentStatus,
  type PipelineStatus,
} from "@/lib/constants";
import { formatDate } from "@/lib/utils";
import { requirePageAuth } from "@/server/auth/guard";
import { listDocuments } from "@/server/services/documents";

export const metadata: Metadata = { title: "Documents" };

type SP = { q?: string; kind?: string; source?: string; status?: string; pipeline?: string; page?: string };

function pick<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

const select = "h-9 rounded-md border border-line-strong bg-white px-2 text-[0.8125rem] focus:border-ink-600 focus:outline-none";

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePageAuth();
  const sp = await searchParams;
  const filters = {
    q: sp.q?.trim().slice(0, 120) || undefined,
    kind: pick<DocumentKind>(sp.kind, DOCUMENT_KINDS),
    source: pick<DocumentSource>(sp.source, DOCUMENT_SOURCES),
    status: pick<DocumentStatus>(sp.status, DOCUMENT_STATUSES),
    pipeline: pick<PipelineStatus>(sp.pipeline, PIPELINE_STATUSES),
  };
  const page = Math.max(1, Number(sp.page) || 1);
  const pageSize = 50;
  const { rows, total } = await listDocuments(filters, page, pageSize);
  const query = Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) as Record<string, string>;
  const href = (p: number) => `/documents?${new URLSearchParams({ ...query, page: String(p) })}`;
  const filtered = Object.keys(query).length > 0;

  return (
    <PageContainer>
      <PageHeader title="Documents" description="Search every generated and uploaded document by student name, enrollment number or document ID." />
      <form method="get" className="mb-4 flex flex-wrap items-center gap-2" role="search">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <input
            name="q"
            defaultValue={filters.q}
            placeholder="Name, enrollment number or document ID"
            aria-label="Search documents"
            className="h-9 w-full rounded-md border border-line-strong bg-white pr-3 pl-8 text-[0.8125rem] focus:border-ink-600 focus:ring-2 focus:ring-ink-100 focus:outline-none"
          />
        </div>
        <select name="kind" defaultValue={filters.kind ?? ""} className={select} aria-label="Document type">
          <option value="">All types</option>
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {DOCUMENT_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <select name="source" defaultValue={filters.source ?? ""} className={select} aria-label="Source">
          <option value="">Generated and scanned</option>
          <option value="GENERATED">Generated</option>
          <option value="UPLOADED">Uploaded scans</option>
        </select>
        <select name="pipeline" defaultValue={filters.pipeline ?? ""} className={select} aria-label="Blockchain status">
          <option value="">Any blockchain status</option>
          {PIPELINE_STATUSES.map((p) => (
            <option key={p} value={p}>
              {PIPELINE_STATUS_LABELS[p]}
            </option>
          ))}
        </select>
        <select name="status" defaultValue={filters.status ?? ""} className={select} aria-label="Status">
          <option value="">Active and revoked</option>
          <option value="ACTIVE">Active</option>
          <option value="REVOKED">Revoked</option>
        </select>
        <button type="submit" className={buttonClasses({ size: "sm", className: "h-9" })}>
          Search
        </button>
        {filtered ? (
          <Link href="/documents" className="text-[0.8125rem] text-muted hover:text-ink-800">
            Clear
          </Link>
        ) : null}
      </form>

      <Panel>
        {rows.length === 0 ? (
          <EmptyState icon={<FileStack className="size-8" />} title={filtered ? "No documents match" : "No documents yet"} description={filtered ? "Try a shorter search or fewer filters." : "Generated and uploaded documents will appear here."} />
        ) : (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>Student</Th>
                  <Th className="hidden md:table-cell">Document</Th>
                  <Th className="hidden lg:table-cell">Issued</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className="hover:bg-ink-50/40">
                    <Td>
                      <Link href={`/documents/${d.id}`} className="font-medium text-ink-800 hover:underline">
                        {d.studentName}
                      </Link>
                      <p className="font-mono text-xs text-muted">{d.enrollmentNo}</p>
                    </Td>
                    <Td className="hidden md:table-cell">
                      <p>{DOCUMENT_KIND_LABELS[d.kind]}</p>
                      <p className="font-mono text-xs text-muted">{d.id}</p>
                    </Td>
                    <Td className="hidden text-muted lg:table-cell">{formatDate(d.issueDate)}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <PipelineBadge status={d.pipelineStatus} />
                        {d.status === "REVOKED" ? <DocumentStatusBadge status={d.status} /> : null}
                      </div>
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
