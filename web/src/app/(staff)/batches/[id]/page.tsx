import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { PageContainer } from "@/components/layout/page";
import { DocumentStatusBadge, PipelineBadge } from "@/components/status";
import { DetailRow, PageHeader, Pagination, Panel, PanelHeader, Table, Td, Th } from "@/components/ui/primitives";
import { DOCUMENT_KIND_LABELS, DOCUMENT_SOURCE_LABELS } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/utils";
import { requirePageAuth } from "@/server/auth/guard";
import { AppError } from "@/server/errors";
import { getBatch } from "@/server/services/batches";
import { listDocuments } from "@/server/services/documents";
import { BatchProgress, DownloadsPanel } from "./batch-live";

export const metadata: Metadata = { title: "Batch" };

export default async function BatchPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ page?: string; show?: string }> }) {
  await requirePageAuth();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();
  let batch;
  try {
    batch = await getBatch(id);
  } catch (err) {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  }
  const page = Math.max(1, Number(sp.page) || 1);
  const pageSize = 50;
  const onlyFailed = sp.show === "failed";
  const { rows, total } = await listDocuments({ batchId: id, ...(onlyFailed ? { pipeline: "FAILED" as const } : {}) }, page, pageSize);
  const href = (p: number) => `/batches/${id}?${new URLSearchParams({ page: String(p), ...(onlyFailed ? { show: "failed" } : {}) })}`;

  return (
    <PageContainer>
      <PageHeader back={{ href: "/batches", label: "Batches" }} title={batch.name} description={`${DOCUMENT_KIND_LABELS[batch.kind]}, ${DOCUMENT_SOURCE_LABELS[batch.source].toLowerCase()}`} />

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-6">
          <BatchProgress id={id} initial={batch.counts} initialState={batch.state} source={batch.source} />

          <Panel>
            <PanelHeader
              title="Documents"
              actions={
                <div className="flex gap-3 text-[0.8125rem]">
                  <Link href={`/batches/${id}`} className={!onlyFailed ? "font-semibold text-ink-900" : "text-muted hover:text-ink-800"}>
                    All
                  </Link>
                  <Link href={`/batches/${id}?show=failed`} className={onlyFailed ? "font-semibold text-ink-900" : "text-muted hover:text-ink-800"}>
                    Failed only
                  </Link>
                </div>
              }
            />
            <Table>
              <thead>
                <tr>
                  <Th>Student</Th>
                  <Th className="hidden md:table-cell">Document ID</Th>
                  <Th>Blockchain</Th>
                  <Th className="hidden sm:table-cell">QR</Th>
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
                      {d.pipelineStatus === "FAILED" && d.lastError ? <p className="mt-1 max-w-md text-xs text-void-600">{d.lastError}</p> : null}
                    </Td>
                    <Td className="hidden font-mono text-xs md:table-cell">{d.id}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        <PipelineBadge status={d.pipelineStatus} />
                        {d.status === "REVOKED" ? <DocumentStatusBadge status={d.status} /> : null}
                      </div>
                    </Td>
                    <Td className="hidden sm:table-cell">
                      {d.pipelineStatus === "ANCHORED" ? (
                        <span className="flex gap-2 text-xs">
                          <a className="font-medium text-ink-700 hover:underline" href={`/api/documents/${d.id}/qr?format=png&download=1`}>
                            PNG
                          </a>
                          <a className="font-medium text-ink-700 hover:underline" href={`/api/documents/${d.id}/qr?format=svg&download=1`}>
                            SVG
                          </a>
                        </span>
                      ) : (
                        <span className="text-xs text-faint">—</span>
                      )}
                    </Td>
                  </tr>
                ))}
                {rows.length === 0 ? (
                  <tr>
                    <Td colSpan={4} className="py-8 text-center text-muted">
                      {onlyFailed ? "No failed documents." : "No documents in this batch yet."}
                    </Td>
                  </tr>
                ) : null}
              </tbody>
            </Table>
            <Pagination page={page} pageSize={pageSize} total={total} href={href} />
          </Panel>
        </div>

        <div className="space-y-6">
          <DownloadsPanel id={id} source={batch.source} anchored={batch.counts.ANCHORED - batch.counts.revoked} />
          <Panel>
            <PanelHeader title="Details" />
            <dl className="divide-y divide-line px-5 py-1">
              <DetailRow label="Issue date">{formatDate(batch.issueDate)}</DetailRow>
              {batch.templateName ? (
                <DetailRow label="Template">
                  {batch.templateId ? (
                    <Link href={`/templates/${batch.templateId}`} className="text-ink-700 hover:underline">
                      {batch.templateName}
                    </Link>
                  ) : (
                    batch.templateName
                  )}{" "}
                  (version {batch.templateVersion})
                </DetailRow>
              ) : null}
              <DetailRow label="Created">
                {batch.createdByName ?? "—"}, {formatDateTime(batch.createdAt)}
              </DetailRow>
              {batch.notes ? <DetailRow label="Notes">{batch.notes}</DetailRow> : null}
            </dl>
          </Panel>
        </div>
      </div>
    </PageContainer>
  );
}
