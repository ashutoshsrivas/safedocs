import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ChevronLeft, CircleAlert, ExternalLink, XCircle } from "lucide-react";
import { CopyButton, Hash } from "@/components/ui/client";
import { DetailRow } from "@/components/ui/primitives";
import { CompareCopy } from "@/components/verify/compare-copy";
import { DevLedgerBanner, PublicFooter, PublicHeader } from "@/components/verify/public-chrome";
import { Seal } from "@/components/verify/seal";
import { formatDate, formatDateTime } from "@/lib/utils";
import { env, verifyUrl } from "@/server/env";
import { AppError } from "@/server/errors";
import { enforceRateLimit, LIMITS } from "@/server/security/rate-limit";
import { requestMeta } from "@/server/security/request";
import { verifyDocument, type CheckStatus, type VerifyOutcome } from "@/server/services/verify";

export const metadata: Metadata = { title: "Verification result", robots: { index: false, follow: false } };

const HEADLINES: Record<VerifyOutcome["state"], string> = {
  VALID: "Genuine document",
  REVOKED: "This document has been revoked",
  NOT_FOUND: "No registered document has this ID",
  PENDING: "Registration in progress",
  TAMPERED: "This record failed its integrity checks",
  UNAVAILABLE: "Verification is unavailable right now",
};

function CheckIcon({ status }: { status: CheckStatus }) {
  if (status === "pass") return <CheckCircle2 className="mt-0.5 size-4.5 shrink-0 text-seal-600" aria-label="Passed" />;
  if (status === "fail") return <XCircle className="mt-0.5 size-4.5 shrink-0 text-void-600" aria-label="Failed" />;
  return <CircleAlert className="mt-0.5 size-4.5 shrink-0 text-pending-600" aria-label="Warning" />;
}

function summary(outcome: VerifyOutcome, institution: string): string {
  const d = outcome.details;
  switch (outcome.state) {
    case "VALID":
      return d
        ? `${d.kindLabel} issued to ${d.studentName} by ${institution} on ${formatDate(d.issueDate)}. All checks passed.`
        : "The blockchain record is valid.";
    case "REVOKED":
      return `${institution} withdrew this document. It must not be accepted.`;
    case "NOT_FOUND":
      return "Check the ID for typing mistakes. If you scanned a QR code and see this, the document is not genuine.";
    case "PENDING":
      return "The university is still writing this document to the blockchain. Check again in a few minutes.";
    case "TAMPERED":
      return "Part of this record does not match what was written to the blockchain. Do not accept the document and contact the university.";
    case "UNAVAILABLE":
      return "The blockchain network could not be reached. No result is shown rather than an unverified one. Try again shortly.";
  }
}

export default async function VerifyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ file?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const config = env();
  const meta = await requestMeta();

  let outcome: VerifyOutcome | null = null;
  let limited = false;
  try {
    enforceRateLimit(LIMITS.verify, meta.ip);
    outcome = await verifyDocument(id);
  } catch (err) {
    if (err instanceof AppError && err.code === "RATE_LIMITED") limited = true;
    else throw err;
  }

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      {config.LEDGER_DRIVER === "dev" ? <DevLedgerBanner /> : null}
      <PublicHeader institution={config.INSTITUTION_NAME} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        <Link href="/" className="mb-6 inline-flex items-center gap-1 text-[0.8125rem] text-muted hover:text-ink-800">
          <ChevronLeft className="size-3.5" aria-hidden /> Verify another document
        </Link>

        {limited || !outcome ? (
          <p className="rounded-md border border-pending-100 bg-pending-50 p-4 text-sm text-pending-700">
            Too many verifications from your network in the last minute. Wait a moment and reload the page.
          </p>
        ) : (
          <>
            <section className="grid items-center gap-6 sm:grid-cols-[12rem_1fr] sm:gap-10" aria-live="polite">
              <Seal state={outcome.state} label={config.INSTITUTION_SHORT_NAME} className="mx-auto w-40 sm:w-48" />
              <div className="text-center sm:text-left">
                <h1 className="font-serif text-[1.75rem] leading-tight font-medium tracking-tight text-ink-900 sm:text-[2.1rem]">
                  {HEADLINES[outcome.state]}
                </h1>
                <p className="mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-muted">{summary(outcome, config.INSTITUTION_NAME)}</p>
                <p className="mt-3 inline-flex flex-wrap items-center justify-center gap-1 text-xs text-muted sm:justify-start">
                  Document ID <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[0.8125rem] text-text ring-1 ring-line">{outcome.documentId}</code>
                  <CopyButton value={verifyUrl(outcome.documentId)} label="Copy link" />
                </p>
              </div>
            </section>

            {sp.file === "match" && outcome.state === "VALID" ? (
              <p className="mt-6 flex items-center gap-2 rounded-md bg-seal-50 px-4 py-3 text-[0.8125rem] text-seal-800">
                <CheckCircle2 className="size-4" aria-hidden /> The PDF you checked is byte-for-byte identical to this registered document.
              </p>
            ) : null}

            <div className="mt-8 grid gap-6 lg:grid-cols-[1fr_1.1fr]">
              <div className="space-y-6">
                {outcome.details ? (
                  <section className="rounded-lg border border-line bg-surface px-5 py-3">
                    <h2 className="py-2 text-[0.9375rem] font-semibold">Document</h2>
                    <dl className="divide-y divide-line">
                      <DetailRow label="Issued to">{outcome.details.studentName}</DetailRow>
                      <DetailRow label="Enrollment number">{outcome.details.enrollmentMasked}</DetailRow>
                      {outcome.details.program ? <DetailRow label="Programme">{outcome.details.program}</DetailRow> : null}
                      <DetailRow label="Document type">{outcome.details.kindLabel}</DetailRow>
                      <DetailRow label="Issue date">{formatDate(outcome.details.issueDate)}</DetailRow>
                      <DetailRow label="Issued by">{outcome.details.institution}</DetailRow>
                      <DetailRow label="Form">{outcome.details.source === "UPLOADED" ? "Scanned original held by the university" : "Digitally issued"}</DetailRow>
                    </dl>
                  </section>
                ) : null}

                <section className="rounded-lg border border-line bg-surface px-5 py-4">
                  <h2 className="text-[0.9375rem] font-semibold">Checks</h2>
                  <ul className="mt-3 space-y-3">
                    {outcome.checks.map((c) => (
                      <li key={c.key} className="flex gap-2.5">
                        <CheckIcon status={c.status} />
                        <div>
                          <p className="text-[0.8125rem] font-medium">{c.label}</p>
                          <p className="text-[0.8125rem] leading-relaxed text-muted">{c.detail}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>

                {outcome.record && outcome.state !== "TAMPERED" ? (
                  <section className="rounded-lg border border-line bg-surface px-5 py-4">
                    <h2 className="mb-3 text-[0.9375rem] font-semibold">Compare your copy</h2>
                    <CompareCopy expectedHash={outcome.record.fileHash} scanned={outcome.record.source === "UPLOADED"} />
                  </section>
                ) : null}
              </div>

              <div className="space-y-6">
                {outcome.canViewFile ? (
                  <section className="overflow-hidden rounded-lg border border-line bg-surface">
                    <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3">
                      <h2 className="text-[0.9375rem] font-semibold">Archived original</h2>
                      <a
                        href={`/api/verify/${encodeURIComponent(outcome.documentId)}/file`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[0.8125rem] font-medium text-ink-700 hover:underline"
                      >
                        Open <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    </header>
                    <iframe
                      src={`/api/verify/${encodeURIComponent(outcome.documentId)}/file#toolbar=0&view=FitH`}
                      title="Archived original document"
                      className="hidden h-[34rem] w-full bg-canvas sm:block"
                    />
                    <p className="px-5 py-3 text-xs text-muted sm:hidden">Open the archived original to compare it with the paper or PDF you received.</p>
                  </section>
                ) : null}

                {outcome.record ? (
                  <details className="group rounded-lg border border-line bg-surface px-5 py-3" open={!outcome.canViewFile}>
                    <summary className="cursor-pointer py-1 text-[0.9375rem] font-semibold marker:text-faint">Blockchain proof</summary>
                    <dl className="mt-2 divide-y divide-line">
                      <DetailRow label="Network">Hyperledger Fabric{outcome.ledger.driver === "dev" ? " (development ledger)" : ""}</DetailRow>
                      <DetailRow label="Channel / chaincode">
                        {outcome.ledger.channel} / {outcome.ledger.chaincode}
                      </DetailRow>
                      <DetailRow label="Issuer identity">{outcome.record.issuer.mspId}</DetailRow>
                      <DetailRow label="Registered">{formatDateTime(outcome.record.issuedAt)}</DetailRow>
                      <DetailRow label="Transaction">
                        <Hash value={outcome.record.issueTxId} />
                      </DetailRow>
                      {outcome.blockNumber !== null ? <DetailRow label="Block">{outcome.blockNumber}</DetailRow> : null}
                      <DetailRow label="File SHA-256">
                        <Hash value={outcome.record.fileHash} />
                      </DetailRow>
                      <DetailRow label="Details SHA-256">
                        <Hash value={outcome.record.metadataHash} />
                      </DetailRow>
                      {outcome.history.length > 0 ? (
                        <DetailRow label="Ledger history">
                          <ol className="space-y-1">
                            {outcome.history.map((h) => (
                              <li key={h.txId} className="text-xs">
                                <span className="font-medium">{h.record?.status === "REVOKED" ? "Revoked" : "Issued"}</span>{" "}
                                {formatDateTime(h.timestamp)} <code className="font-mono text-faint">{h.txId.slice(0, 12)}…</code>
                              </li>
                            ))}
                          </ol>
                        </DetailRow>
                      ) : null}
                    </dl>
                  </details>
                ) : null}
              </div>
            </div>
            <p className="mt-6 text-xs text-faint">Checked {formatDateTime(outcome.checkedAt)} against the live ledger.</p>
          </>
        )}
      </main>
      <PublicFooter institution={config.INSTITUTION_NAME} address={config.INSTITUTION_ADDRESS} />
    </div>
  );
}
