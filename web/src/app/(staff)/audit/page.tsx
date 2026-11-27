import type { Metadata } from "next";
import Link from "next/link";
import { Search } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { NoAccess } from "@/components/no-access";
import { buttonClasses } from "@/components/ui/button";
import { Badge, PageHeader, Pagination, Panel, Table, Td, Th, type Tone } from "@/components/ui/primitives";
import { formatDateTime } from "@/lib/utils";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { listAudit } from "@/server/services/audit";

export const metadata: Metadata = { title: "Audit log" };

function tone(action: string): Tone {
  if (action.includes("failed") || action.includes("locked") || action.includes("revoked")) return "void";
  if (action.startsWith("auth.")) return "neutral";
  if (action.includes("anchored")) return "seal";
  return "ink";
}

function targetHref(type: string | null, id: string | null): string | null {
  if (!id) return null;
  if (type === "document") return `/documents/${id}`;
  if (type === "batch") return `/batches/${id}`;
  if (type === "template") return `/templates/${id}`;
  return null;
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ q?: string; action?: string; page?: string }> }) {
  const auth = await requirePageAuth();
  if (!hasPermission(auth, "audit:read")) return <NoAccess />;
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const pageSize = 50;
  const q = sp.q?.trim().slice(0, 120) || undefined;
  const action = sp.action && /^[a-z_.]+$/.test(sp.action) ? sp.action : undefined;
  const { rows, total } = await listAudit({ q, action, page, pageSize });
  const href = (p: number) => `/audit?${new URLSearchParams({ ...(q ? { q } : {}), ...(action ? { action } : {}), page: String(p) })}`;

  return (
    <PageContainer>
      <PageHeader title="Audit log" description="Every sign-in, change, issue, download and revocation, newest first. Issuance and revocation are also recorded on the blockchain." />
      <form method="get" className="mb-4 flex flex-wrap gap-2" role="search">
        <div className="relative min-w-60 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <input name="q" defaultValue={q} placeholder="Email or target ID" aria-label="Search audit log" className="h-9 w-full rounded-md border border-line-strong bg-white pr-3 pl-8 text-[0.8125rem] focus:border-ink-600 focus:outline-none" />
        </div>
        <input name="action" defaultValue={action} placeholder="Action, e.g. document.revoked" aria-label="Action" className="h-9 w-64 rounded-md border border-line-strong bg-white px-3 font-mono text-xs focus:border-ink-600 focus:outline-none" />
        <button type="submit" className={buttonClasses({ size: "sm", className: "h-9" })}>
          Filter
        </button>
        {q || action ? (
          <Link href="/audit" className="self-center text-[0.8125rem] text-muted hover:text-ink-800">
            Clear
          </Link>
        ) : null}
      </form>
      <Panel>
        <Table>
          <thead>
            <tr>
              <Th className="w-44">When</Th>
              <Th>Action</Th>
              <Th>Who</Th>
              <Th className="hidden md:table-cell">Target</Th>
              <Th className="hidden xl:table-cell">Details</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const link = targetHref(r.targetType, r.targetId);
              return (
                <tr key={r.id}>
                  <Td className="tabular text-xs whitespace-nowrap text-muted">{formatDateTime(r.createdAt)}</Td>
                  <Td>
                    <Badge tone={tone(r.action)}>{r.action}</Badge>
                  </Td>
                  <Td>
                    <p>{r.actorEmail ?? <span className="text-muted">System</span>}</p>
                    {r.ip && r.ip !== "unknown" ? <p className="font-mono text-xs text-faint">{r.ip}</p> : null}
                  </Td>
                  <Td className="hidden max-w-56 md:table-cell">
                    {r.targetId ? (
                      link ? (
                        <Link href={link} className="font-mono text-xs break-all text-ink-700 hover:underline">
                          {r.targetId}
                        </Link>
                      ) : (
                        <span className="font-mono text-xs break-all">{r.targetId}</span>
                      )
                    ) : (
                      "—"
                    )}
                  </Td>
                  <Td className="hidden max-w-md xl:table-cell">
                    <code className="line-clamp-2 font-mono text-[11px] text-muted">{Object.keys(r.details).length ? JSON.stringify(r.details) : ""}</code>
                  </Td>
                </tr>
              );
            })}
            {rows.length === 0 ? (
              <tr>
                <Td colSpan={5} className="py-8 text-center text-muted">
                  No entries.
                </Td>
              </tr>
            ) : null}
          </tbody>
        </Table>
        <Pagination page={page} pageSize={pageSize} total={total} href={href} />
      </Panel>
    </PageContainer>
  );
}
