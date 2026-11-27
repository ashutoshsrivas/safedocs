import type { Metadata } from "next";
import { CheckCircle2, TriangleAlert, XCircle } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { NoAccess } from "@/components/no-access";
import { Badge, DetailRow, PageHeader, Panel, PanelHeader, Table, Td, Th } from "@/components/ui/primitives";
import { formatDate, formatNumber } from "@/lib/utils";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { ledger } from "@/server/ledger";

export const metadata: Metadata = { title: "Blockchain network" };

export default async function NetworkPage() {
  const auth = await requirePageAuth();
  if (!hasPermission(auth, "network:read")) return <NoAccess />;
  const status = await ledger()
    .status()
    .catch((err: Error) => ({ error: err.message }));

  if ("error" in status) {
    return (
      <PageContainer>
        <PageHeader title="Blockchain network" />
        <p className="rounded-md border border-void-100 bg-void-50 px-4 py-3 text-[0.8125rem] text-void-700">Could not read the network status: {status.error}</p>
      </PageContainer>
    );
  }

  const healthy = status.ping !== null && status.ping.canIssue;
  const expiring = status.identity && status.identity.daysRemaining < 60;

  return (
    <PageContainer>
      <PageHeader title="Blockchain network" description="Live status of the Hyperledger Fabric network this registry writes to." />

      {status.driver === "dev" ? (
        <p className="mb-6 rounded-md border border-pending-100 bg-pending-50 px-4 py-3 text-[0.8125rem] text-pending-700">
          This server uses the development ledger, a local file that imitates the chaincode. Set LEDGER_DRIVER=fabric and the Fabric identity paths before issuing real documents.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel>
          <PanelHeader
            title="Channel"
            actions={
              healthy ? (
                <Badge tone="seal">
                  <CheckCircle2 className="size-3" /> Ready to issue
                </Badge>
              ) : (
                <Badge tone="void">
                  <XCircle className="size-3" /> Not ready
                </Badge>
              )
            }
          />
          <dl className="divide-y divide-line px-5 py-1">
            <DetailRow label="Channel">{status.channel}</DetailRow>
            <DetailRow label="Chaincode">{status.chaincode}</DetailRow>
            <DetailRow label="Organisation (MSP)">{status.mspId}</DetailRow>
            <DetailRow label="Block height">{status.blockHeight === null ? "—" : formatNumber(status.blockHeight)}</DetailRow>
            <DetailRow label="Gateway peer">{status.connectedPeer ?? "Not connected yet"}</DetailRow>
            <DetailRow label="Chaincode response">
              {status.ping ? (
                <>
                  Reachable. Issuing permission:{" "}
                  <span className={status.ping.canIssue ? "font-medium text-seal-700" : "font-medium text-void-600"}>{status.ping.canIssue ? "granted" : "missing (safedocs.role=issuer attribute)"}</span>
                </>
              ) : (
                <span className="text-void-600">{status.pingError ?? "No response"}</span>
              )}
            </DetailRow>
          </dl>
        </Panel>

        <Panel>
          <PanelHeader
            title="Application identity"
            description="The X.509 certificate SafeDocs signs transactions with."
            actions={expiring ? <Badge tone="pending"><TriangleAlert className="size-3" /> Renew soon</Badge> : null}
          />
          {status.identity ? (
            <dl className="divide-y divide-line px-5 py-1">
              <DetailRow label="Subject" mono>
                {status.identity.subject}
              </DetailRow>
              <DetailRow label="Issued by" mono>
                {status.identity.issuer}
              </DetailRow>
              <DetailRow label="Valid until">
                {formatDate(status.identity.validTo)} ({status.identity.daysRemaining} days)
              </DetailRow>
              <DetailRow label="Attributes" mono>
                {Object.keys(status.identity.attributes).length ? Object.entries(status.identity.attributes).map(([k, v]) => `${k}=${v}`).join(", ") : "—"}
              </DetailRow>
            </dl>
          ) : (
            <p className="px-5 py-4 text-[0.8125rem] text-muted">No certificate loaded.</p>
          )}
        </Panel>
      </div>

      {status.peers.length ? (
        <Panel className="mt-6">
          <PanelHeader title="Peers" description="SafeDocs fails over to the next peer automatically if one stops responding." />
          <Table>
            <thead>
              <tr>
                <Th>Endpoint</Th>
                <Th>TLS name</Th>
                <Th>Status</Th>
                <Th>Latency</Th>
              </tr>
            </thead>
            <tbody>
              {status.peers.map((p) => (
                <tr key={p.endpoint}>
                  <Td className="font-mono text-xs">{p.endpoint}</Td>
                  <Td className="font-mono text-xs text-muted">{p.hostAlias}</Td>
                  <Td>
                    {p.reachable ? (
                      <Badge tone="seal">Reachable</Badge>
                    ) : (
                      <span className="text-xs text-void-600" title={p.error}>
                        Unreachable
                      </span>
                    )}
                  </Td>
                  <Td className="tabular text-muted">{p.latencyMs === null ? "—" : `${p.latencyMs} ms`}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Panel>
      ) : null}
    </PageContainer>
  );
}
