import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Download, ExternalLink, TriangleAlert } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { DocumentStatusBadge, PipelineBadge } from "@/components/status";
import { buttonClasses } from "@/components/ui/button";
import { CopyButton, Hash } from "@/components/ui/client";
import { DetailRow, PageHeader, Panel, PanelHeader } from "@/components/ui/primitives";
import { DOCUMENT_KIND_LABELS, DOCUMENT_SOURCE_LABELS } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/utils";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { verifyUrl } from "@/server/env";
import { AppError } from "@/server/errors";
import { ledger, type ChainHistoryEntry, type ChainRecord } from "@/server/ledger";
import { getDocument } from "@/server/services/documents";
import { getTemplateVersion } from "@/server/services/templates";
import { normalizeDocumentId } from "@/server/services/verify";
import { RetryButton, RevokeButton } from "./document-actions";

export const metadata: Metadata = { title: "Document" };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePageAuth();
  const id = normalizeDocumentId((await params).id);
  if (!id) notFound();
  let doc;
  try {
    doc = await getDocument(id);
  } catch (err) {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  }

  let chain: { ok: true; record: ChainRecord | null; history: ChainHistoryEntry[] } | { ok: false; error: string };
  try {
    const [record, history] = await Promise.all([ledger().query(doc.id), ledger().history(doc.id)]);
    chain = { ok: true, record, history };
  } catch (err) {
    chain = { ok: false, error: (err as Error).message };
  }

  const labels: Record<string, string> = {};
  const subjectLabels: Record<string, string> = {};
  if (doc.templateId && doc.templateVersion !== null) {
    const version = await getTemplateVersion(doc.templateId, doc.templateVersion).catch(() => null);
    for (const f of version?.definition.fields ?? []) labels[f.key] = f.label;
    for (const s of version?.definition.subjectFields ?? []) subjectLabels[s.key] = s.label;
  }

  const url = verifyUrl(doc.id);
  const anchored = doc.pipelineStatus === "ANCHORED";
  const canRevoke = hasPermission(auth, "documents:revoke") && anchored && doc.status === "ACTIVE";
  const canRetry = hasPermission(auth, "documents:issue") && doc.pipelineStatus === "FAILED";
  const record = chain.ok ? chain.record : null;
  const hashesMatch = record ? record.fileHash === doc.fileHash && record.metadataHash === doc.metadataHash : null;
  const subjectKeys = [...new Set(doc.data.subjects.flatMap((s) => Object.keys(s)))];

  return (
    <PageContainer>
      <PageHeader
        back={{ href: `/batches/${doc.batchId}`, label: doc.batchName }}
        title={doc.studentName}
        description={`${DOCUMENT_KIND_LABELS[doc.kind]} for ${doc.enrollmentNo}, issued ${formatDate(doc.issueDate)}`}
        actions={
          <>
            {canRetry ? <RetryButton id={doc.id} /> : null}
            {doc.fileKey ? (
              <a href={`/api/documents/${doc.id}/file`} className={buttonClasses({ variant: "secondary" })}>
                <Download className="size-4" aria-hidden /> Download PDF
              </a>
            ) : null}
            {canRevoke ? <RevokeButton id={doc.id} studentName={doc.studentName} /> : null}
          </>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <PipelineBadge status={doc.pipelineStatus} />
        <DocumentStatusBadge status={doc.status} />
        <code className="rounded bg-white px-2 py-0.5 font-mono text-xs ring-1 ring-line">{doc.id}</code>
      </div>

      {doc.pipelineStatus === "FAILED" && doc.lastError ? (
        <p className="mb-6 flex items-start gap-2 rounded-md border border-void-100 bg-void-50 px-4 py-3 text-[0.8125rem] text-void-700">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {doc.lastError}
        </p>
      ) : null}
      {doc.status === "REVOKED" ? (
        <p className="mb-6 rounded-md border border-void-100 bg-void-50 px-4 py-3 text-[0.8125rem] text-void-700">
          Revoked {formatDateTime(doc.revokedAt)} by {doc.revokedByName ?? "an administrator"}. Reason: {doc.revokedReason}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <div className="space-y-6">
          {doc.fileKey ? (
            <Panel className="overflow-hidden">
              <PanelHeader
                title="Document"
                actions={
                  <a href={`/api/documents/${doc.id}/file?inline=1`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[0.8125rem] font-medium text-ink-700 hover:underline">
                    Open <ExternalLink className="size-3.5" aria-hidden />
                  </a>
                }
              />
              <iframe src={`/api/documents/${doc.id}/file?inline=1#view=FitH`} title={`PDF of ${doc.id}`} className="h-[40rem] w-full bg-canvas" />
            </Panel>
          ) : (
            <Panel>
              <PanelHeader title="Document" description="The PDF is being generated." />
            </Panel>
          )}

          <Panel>
            <PanelHeader title="Recorded details" description="These values are fingerprinted; the fingerprint is on the blockchain." />
            <dl className="divide-y divide-line px-5 py-1">
              {Object.entries(doc.data.fields).map(([k, v]) => (
                <DetailRow key={k} label={labels[k] ?? k}>
                  {v || <span className="text-faint">—</span>}
                </DetailRow>
              ))}
            </dl>
            {doc.data.subjects.length ? (
              <div className="overflow-x-auto border-t border-line">
                <table className="w-full text-left text-[0.8125rem]">
                  <thead>
                    <tr className="bg-ink-50/60 text-xs text-muted">
                      {subjectKeys.map((k) => (
                        <th key={k} className="px-4 py-2 font-medium">
                          {subjectLabels[k] ?? k}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {doc.data.subjects.map((s, i) => (
                      <tr key={i} className="border-t border-line">
                        {subjectKeys.map((k) => (
                          <td key={k} className="px-4 py-2">
                            {s[k] ?? ""}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </Panel>
        </div>

        <div className="space-y-6">
          <Panel>
            <PanelHeader title="Verification" description={anchored ? "Share the link or print the QR code." : "Available once the document is on the blockchain."} />
            <div className="grid gap-4 px-5 py-4 sm:grid-cols-[9rem_1fr]">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR served by our API */}
              <img src={`/api/documents/${doc.id}/qr?format=svg`} alt={`Verification QR for ${doc.id}`} className={`size-36 rounded-md border border-line bg-white p-1 ${anchored ? "" : "opacity-30"}`} />
              <div className="min-w-0 space-y-3">
                <div>
                  <p className="text-xs text-muted">Verification link</p>
                  <p className="font-mono text-xs break-all">{url}</p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    <CopyButton value={url} label="Copy link" />
                    <a href={`/verify/${doc.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-ink-700 hover:bg-ink-50">
                      <ExternalLink className="size-3.5" aria-hidden /> Open
                    </a>
                  </div>
                </div>
                {anchored ? (
                  <div className="flex flex-wrap gap-2">
                    <a href={`/api/documents/${doc.id}/qr?format=png&size=1024&download=1`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
                      <Download className="size-3.5" aria-hidden /> QR PNG
                    </a>
                    <a href={`/api/documents/${doc.id}/qr?format=svg&download=1`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
                      <Download className="size-3.5" aria-hidden /> QR SVG
                    </a>
                  </div>
                ) : null}
              </div>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              title="Blockchain record"
              actions={
                hashesMatch === true ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-seal-700">
                    <CheckCircle2 className="size-3.5" aria-hidden /> Matches the register
                  </span>
                ) : hashesMatch === false ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-void-600">
                    <TriangleAlert className="size-3.5" aria-hidden /> Differs from the register
                  </span>
                ) : null
              }
            />
            <dl className="divide-y divide-line px-5 py-1">
              {!chain.ok ? (
                <DetailRow label="Ledger">
                  <span className="text-void-600">Unreachable: {chain.error}</span>
                </DetailRow>
              ) : !record ? (
                <DetailRow label="Ledger">{anchored ? <span className="text-void-600">Not found on the ledger</span> : "Not registered yet"}</DetailRow>
              ) : (
                <>
                  <DetailRow label="Status">{record.status === "REVOKED" ? "Revoked" : "Active"}</DetailRow>
                  <DetailRow label="Registered">{formatDateTime(record.issuedAt)}</DetailRow>
                  <DetailRow label="Issuer">{record.issuer.mspId}</DetailRow>
                  <DetailRow label="Transaction">
                    <Hash value={record.issueTxId} />
                  </DetailRow>
                  {doc.blockNumber !== null ? <DetailRow label="Block">{doc.blockNumber}</DetailRow> : null}
                  <DetailRow label="File SHA-256">
                    <Hash value={record.fileHash} />
                  </DetailRow>
                  <DetailRow label="Details SHA-256">
                    <Hash value={record.metadataHash} />
                  </DetailRow>
                  <DetailRow label="Subject reference">
                    <Hash value={record.subjectRef} />
                  </DetailRow>
                  {record.revocation ? (
                    <DetailRow label="Revocation">
                      {formatDateTime(record.revocation.revokedAt)}, {record.revocation.reason} <Hash value={record.revocation.txId} />
                    </DetailRow>
                  ) : null}
                </>
              )}
            </dl>
            {chain.ok && chain.history.length ? (
              <div className="border-t border-line px-5 py-3">
                <p className="mb-2 text-xs font-medium text-muted">Ledger history</p>
                <ol className="space-y-1.5 text-xs">
                  {chain.history.map((h) => (
                    <li key={h.txId} className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{h.record?.status === "REVOKED" ? "Revoked" : "Issued"}</span>
                      <span className="text-muted">{formatDateTime(h.timestamp)}</span>
                      <code className="font-mono text-faint">{h.txId.slice(0, 16)}…</code>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </Panel>

          <Panel>
            <PanelHeader title="Register entry" />
            <dl className="divide-y divide-line px-5 py-1">
              <DetailRow label="Source">{DOCUMENT_SOURCE_LABELS[doc.source]}</DetailRow>
              {doc.originalFilename ? <DetailRow label="Uploaded file">{doc.originalFilename}</DetailRow> : null}
              {doc.templateId ? (
                <DetailRow label="Template">
                  <Link href={`/templates/${doc.templateId}`} className="text-ink-700 hover:underline">
                    Version {doc.templateVersion}
                  </Link>
                </DetailRow>
              ) : null}
              <DetailRow label="Created">
                {doc.createdByName ?? "—"}, {formatDateTime(doc.createdAt)}
              </DetailRow>
              {doc.fileSize ? <DetailRow label="File size">{Math.round(doc.fileSize / 1024)} KB</DetailRow> : null}
            </dl>
          </Panel>
        </div>
      </div>
    </PageContainer>
  );
}
