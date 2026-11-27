"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Archive, Download, FileText, Printer, QrCode, RotateCcw, Sheet, Tags } from "lucide-react";
import { toast } from "sonner";
import { BatchStateBadge } from "@/components/status";
import { Button } from "@/components/ui/button";
import { Panel, PanelHeader, Progress } from "@/components/ui/primitives";
import { api, errorMessage } from "@/lib/client/api";
import { formatNumber, pluralize } from "@/lib/utils";

type Counts = { QUEUED: number; GENERATING: number; STORED: number; ANCHORING: number; ANCHORED: number; FAILED: number; total: number; revoked: number };
type State = "PROCESSING" | "COMPLETED" | "COMPLETED_WITH_ERRORS" | "EMPTY";

export function BatchProgress({ id, initial, initialState, source }: { id: string; initial: Counts; initialState: State; source: "GENERATED" | "UPLOADED" }) {
  const router = useRouter();
  const [counts, setCounts] = useState(initial);
  const [state, setState] = useState(initialState);
  const last = useRef(`${initial.ANCHORED}|${initial.FAILED}`);

  useEffect(() => {
    if (state !== "PROCESSING") return;
    const timer = setInterval(async () => {
      try {
        const res = await api<{ batch: { counts: Counts; state: State } }>(`/api/batches/${id}`);
        setCounts(res.batch.counts);
        setState(res.batch.state);
        const sig = `${res.batch.counts.ANCHORED}|${res.batch.counts.FAILED}`;
        if (sig !== last.current || res.batch.state !== "PROCESSING") {
          last.current = sig;
          router.refresh();
        }
      } catch {
        // keep polling; transient errors are expected while the server restarts
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [id, state, router]);

  const generating = counts.QUEUED + counts.GENERATING;
  const anchoring = counts.STORED + counts.ANCHORING;
  const stages =
    source === "GENERATED"
      ? [
          { label: "Waiting for PDF generation", value: generating },
          { label: "Waiting for the blockchain", value: anchoring },
          { label: "Registered on the blockchain", value: counts.ANCHORED },
        ]
      : [
          { label: "Waiting for the blockchain", value: anchoring },
          { label: "Registered on the blockchain", value: counts.ANCHORED },
        ];

  return (
    <Panel>
      <PanelHeader title="Progress" actions={<BatchStateBadge state={state} />} />
      <div className="space-y-4 px-5 py-4">
        <div>
          <div className="mb-1.5 flex justify-between text-[0.8125rem]">
            <span className="font-medium">
              {formatNumber(counts.ANCHORED)} of {formatNumber(counts.total)} registered
            </span>
            <span className="tabular text-muted">{counts.total ? Math.round((counts.ANCHORED / counts.total) * 100) : 0}%</span>
          </div>
          <Progress value={counts.ANCHORED} max={counts.total} />
        </div>
        <dl className="grid gap-2 text-[0.8125rem] sm:grid-cols-3">
          {stages.map((s) => (
            <div key={s.label} className="rounded-md bg-canvas px-3 py-2">
              <dt className="text-xs text-muted">{s.label}</dt>
              <dd className="tabular text-base font-semibold">{formatNumber(s.value)}</dd>
            </div>
          ))}
        </dl>
        {counts.FAILED > 0 ? <RetryFailed id={id} failed={counts.FAILED} onRetried={() => setState("PROCESSING")} /> : null}
        {counts.revoked > 0 ? <p className="text-xs text-muted">{pluralize(counts.revoked, "document")} in this batch have been revoked and are left out of downloads.</p> : null}
      </div>
    </Panel>
  );
}

function RetryFailed({ id, failed, onRetried }: { id: string; failed: number; onRetried: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-void-100 bg-void-50 px-3 py-2.5 text-[0.8125rem] text-void-700">
      <span>{pluralize(failed, "document")} could not be registered. The reasons are listed below.</span>
      <Button
        size="sm"
        variant="secondary"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const res = await api<{ retried: number }>(`/api/batches/${id}`, { method: "POST" });
            toast.success(`Retrying ${pluralize(res.retried, "document")}.`);
            onRetried();
            router.refresh();
          } catch (err) {
            toast.error(errorMessage(err));
          }
          setBusy(false);
        }}
      >
        <RotateCcw className="size-3.5" /> Retry failed
      </Button>
    </div>
  );
}

export function DownloadsPanel({ id, source, anchored }: { id: string; source: "GENERATED" | "UPLOADED"; anchored: number }) {
  const base = `/api/batches/${id}/download?format=`;
  const items =
    source === "GENERATED"
      ? [
          { format: "zip", icon: Archive, title: "All PDFs (ZIP)", text: "Every document with its verification QR, plus a manifest." },
          { format: "merged", icon: Printer, title: "Print file (one PDF)", text: "All documents in one PDF for bulk printing (up to 500)." },
          { format: "manifest", icon: Sheet, title: "Links and fingerprints (CSV)", text: "IDs, verification links, SHA-256 hashes and transaction IDs." },
          { format: "qr", icon: QrCode, title: "QR codes only (ZIP)", text: "PNG and SVG for each document." },
        ]
      : [
          { format: "qr", icon: QrCode, title: "QR codes (ZIP)", text: "PNG (1024 px) and SVG for each scan, plus links.csv." },
          { format: "labels", icon: Tags, title: "QR sticker sheet (PDF)", text: "A4, 21 labels per page (63.5 × 38.1 mm) to stick on originals." },
          { format: "manifest", icon: Sheet, title: "Verification links (CSV)", text: "ID, student, link, hash and transaction for each scan." },
        ];
  return (
    <Panel>
      <PanelHeader title="Downloads" description={anchored ? `Includes the ${formatNumber(anchored)} documents registered so far.` : "Available once documents are registered on the blockchain."} />
      <ul className="divide-y divide-line">
        {items.map(({ format, icon: Icon, title, text }) => (
          <li key={format}>
            <a
              href={anchored ? `${base}${format}` : undefined}
              aria-disabled={!anchored}
              className={`flex items-start gap-3 px-5 py-3 ${anchored ? "hover:bg-ink-50/60" : "pointer-events-none opacity-50"}`}
            >
              <Icon className="mt-0.5 size-4.5 shrink-0 text-ink-700" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-[0.8125rem] font-medium">{title}</span>
                <span className="block text-xs text-muted">{text}</span>
              </span>
              <Download className="mt-0.5 size-4 text-faint" aria-hidden />
            </a>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export function FileIcon() {
  return <FileText className="size-3.5" aria-hidden />;
}
