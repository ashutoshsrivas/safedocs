import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, FileUp, Sparkles, TriangleAlert } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { BatchStateBadge } from "@/components/status";
import { buttonClasses } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, PanelHeader, Progress, Table, Td, Th } from "@/components/ui/primitives";
import { DOCUMENT_KIND_LABELS, DOCUMENT_SOURCE_LABELS } from "@/lib/constants";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { env } from "@/server/env";
import { ledger, type PingResult } from "@/server/ledger";
import { listBatches } from "@/server/services/batches";
import { documentStats } from "@/server/services/documents";

export const metadata: Metadata = { title: "Dashboard" };

async function pingLedger(): Promise<{ ok: true; ping: PingResult } | { ok: false; error: string }> {
  try {
    const ping = await Promise.race([
      ledger().ping(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("No response within 5 seconds")), 5000)),
    ]);
    return { ok: true, ping };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export default async function DashboardPage() {
  const auth = await requirePageAuth();
  const canIssue = hasPermission(auth, "documents:issue");
  const canSeeNetwork = hasPermission(auth, "network:read");
  const [stats, recent, chain] = await Promise.all([
    documentStats(),
    listBatches({ page: 1, pageSize: 8 }),
    canSeeNetwork ? pingLedger() : Promise.resolve(null),
  ]);
  const config = env();

  const cells = [
    { label: "On the blockchain", value: stats.anchored, href: "/documents?pipeline=ANCHORED" },
    { label: "Being processed", value: stats.inProgress, href: "/documents?pipeline=STORED" },
    { label: "Failed", value: stats.failed, href: "/documents?pipeline=FAILED", alert: stats.failed > 0 },
    { label: "Revoked", value: stats.revoked, href: "/documents?status=REVOKED" },
    { label: "Added in the last 30 days", value: stats.last30Days, href: "/documents" },
  ];

  return (
    <PageContainer>
      <PageHeader
        title={`Welcome, ${auth.user.name.split(" ")[0]}`}
        description={`Register of documents issued by ${config.INSTITUTION_NAME}.`}
        actions={
          canIssue ? (
            <>
              <Link href="/upload" className={buttonClasses({ variant: "secondary" })}>
                <FileUp className="size-4" aria-hidden /> Upload scans
              </Link>
              <Link href="/issue" className={buttonClasses()}>
                <Sparkles className="size-4" aria-hidden /> Generate documents
              </Link>
            </>
          ) : null
        }
      />

      <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-line bg-surface sm:grid-cols-3 lg:grid-cols-5">
        {cells.map((c, i) => (
          <Link
            key={c.label}
            href={c.href}
            className={`group px-5 py-4 hover:bg-ink-50/60 ${i > 0 ? "border-line sm:border-l" : ""} ${i > 1 ? "border-t sm:border-t-0" : ""}`}
          >
            <p className={`tabular text-2xl font-semibold ${c.alert ? "text-void-600" : "text-ink-900"}`}>{formatNumber(c.value)}</p>
            <p className="mt-0.5 text-[0.8125rem] text-muted group-hover:text-ink-800">{c.label}</p>
          </Link>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_20rem]">
        <Panel>
          <PanelHeader
            title="Recent batches"
            actions={
              <Link href="/batches" className="text-[0.8125rem] font-medium text-ink-700 hover:underline">
                All batches
              </Link>
            }
          />
          {recent.items.length === 0 ? (
            <EmptyState
              title="Nothing issued yet"
              description="Generate documents from a template, or register scanned originals, to see them here."
              action={canIssue ? <Link href="/issue" className={buttonClasses({ size: "sm" })}>Generate documents</Link> : null}
            />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Batch</Th>
                  <Th className="hidden md:table-cell">Type</Th>
                  <Th className="w-44">Registered</Th>
                  <Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {recent.items.map((b) => (
                  <tr key={b.id} className="hover:bg-ink-50/40">
                    <Td>
                      <Link href={`/batches/${b.id}`} className="font-medium text-ink-800 hover:underline">
                        {b.name}
                      </Link>
                      <p className="text-xs text-muted">
                        {DOCUMENT_SOURCE_LABELS[b.source]}, {formatDateTime(b.createdAt)}
                      </p>
                    </Td>
                    <Td className="hidden text-muted md:table-cell">{DOCUMENT_KIND_LABELS[b.kind]}</Td>
                    <Td>
                      <Progress value={b.counts.ANCHORED} max={b.counts.total} />
                      <p className="tabular mt-1 text-xs text-muted">
                        {formatNumber(b.counts.ANCHORED)} of {formatNumber(b.counts.total)}
                      </p>
                    </Td>
                    <Td>
                      <BatchStateBadge state={b.state} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Panel>

        {chain ? (
          <Panel className="self-start">
            <PanelHeader
              title="Blockchain"
              actions={
                <Link href="/network" className="text-[0.8125rem] font-medium text-ink-700 hover:underline">
                  Details
                </Link>
              }
            />
            <div className="space-y-3 px-5 py-4 text-[0.8125rem]">
              {chain.ok ? (
                <p className="flex items-center gap-2 font-medium text-seal-700">
                  <CheckCircle2 className="size-4" aria-hidden /> Connected
                </p>
              ) : (
                <p className="flex items-start gap-2 font-medium text-void-600">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> Unreachable. New documents wait in the queue until it is back.
                </p>
              )}
              <dl className="space-y-1.5 text-muted">
                <div className="flex justify-between gap-3">
                  <dt>Ledger</dt>
                  <dd className="text-text">{config.LEDGER_DRIVER === "fabric" ? "Hyperledger Fabric" : "Development ledger"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Channel</dt>
                  <dd className="font-mono text-xs text-text">{config.FABRIC_CHANNEL}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt>Organisation</dt>
                  <dd className="font-mono text-xs text-text">{config.FABRIC_MSP_ID}</dd>
                </div>
                {chain.ok ? (
                  <div className="flex justify-between gap-3">
                    <dt>Issuing permission</dt>
                    <dd className={chain.ping.canIssue ? "text-seal-700" : "text-void-600"}>{chain.ping.canIssue ? "Granted" : "Missing"}</dd>
                  </div>
                ) : null}
              </dl>
            </div>
          </Panel>
        ) : null}
      </div>
    </PageContainer>
  );
}
