"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import Papa from "papaparse";
import { CheckCircle2, Download, FileSpreadsheet, FileUp, Loader2, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonClasses } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Progress } from "@/components/ui/primitives";
import { DOCUMENT_KIND_LABELS, DOCUMENT_KINDS, type DocumentKind } from "@/lib/constants";
import { api, errorMessage } from "@/lib/client/api";
import { cn, formatBytes, pluralize } from "@/lib/utils";

type RowStatus = "ready" | "uploading" | "done" | "error";
type Row = {
  key: string;
  file: File;
  studentName: string;
  enrollmentNo: string;
  program: string;
  kind: DocumentKind | "";
  extra: Record<string, string>;
  status: RowStatus;
  message?: string;
  documentId?: string;
};

const ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";
const CONCURRENCY = 3;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** GE21CS0045_Aarav_Sharma.pdf → enrollment GE21CS0045, name Aarav Sharma */
function guessFromFilename(name: string): { enrollmentNo: string; studentName: string } {
  const base = name.replace(/\.[a-z0-9]+$/i, "");
  const m = /^([A-Za-z]*\d[A-Za-z0-9]{3,})[\s_-]+(.+)$/.exec(base);
  if (!m) return { enrollmentNo: "", studentName: "" };
  return { enrollmentNo: m[1]!.toUpperCase(), studentName: m[2]!.replace(/[_-]+/g, " ").trim() };
}

function sampleCsv() {
  const csv = "filename,studentName,enrollmentNo,program,kind,issueDate\r\nGE21CS0045.pdf,Aarav Sharma,GE21CS0045,B.Tech Computer Science,DEGREE,2026-06-30\r\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "scan-details-sample.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function UploadFlow({ maxMb }: { maxMb: number }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DocumentKind>("MARKSHEET");
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [batchId, setBatchId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const csvInput = useRef<HTMLInputElement>(null);

  const done = rows.filter((r) => r.status === "done").length;
  const failed = rows.filter((r) => r.status === "error").length;
  const pending = rows.filter((r) => r.status !== "done");
  const incomplete = pending.filter((r) => !r.studentName.trim() || !r.enrollmentNo.trim());

  function addFiles(list: FileList | File[]) {
    const next: Row[] = [];
    for (const file of Array.from(list)) {
      if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) {
        toast.error(`${file.name}: only PDF, JPEG and PNG files can be registered.`);
        continue;
      }
      if (file.size > maxMb * 1024 * 1024) {
        toast.error(`${file.name} is larger than ${maxMb} MB.`);
        continue;
      }
      if (rows.some((r) => r.file.name === file.name && r.file.size === file.size)) continue;
      next.push({ key: `${file.name}-${file.size}-${Math.random()}`, file, program: "", kind: "", extra: {}, status: "ready", ...guessFromFilename(file.name) });
    }
    setRows((r) => [...r, ...next]);
  }

  function applyCsv(file: File) {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: "greedy",
      transformHeader: (h) => h.trim(),
      complete: (result) => {
        const byName = new Map(result.data.map((r) => [(r.filename ?? r.file ?? r.Filename ?? "").trim().toLowerCase(), r]));
        let matched = 0;
        setRows((list) =>
          list.map((row) => {
            const rec = byName.get(row.file.name.toLowerCase());
            if (!rec) return row;
            matched++;
            const get = (k: string) => Object.entries(rec).find(([h]) => norm(h) === norm(k))?.[1]?.trim() ?? "";
            const extra: Record<string, string> = {};
            for (const [h, v] of Object.entries(rec)) {
              const key = h.replace(/[^a-zA-Z0-9_]/g, "");
              if (!["filename", "file", "studentname", "enrollmentno", "program", "kind", "issuedate"].includes(norm(h)) && /^[a-zA-Z]/.test(key) && v) extra[key] = v.trim();
            }
            const k = get("kind").toUpperCase() as DocumentKind;
            return {
              ...row,
              studentName: get("studentName") || row.studentName,
              enrollmentNo: get("enrollmentNo") || row.enrollmentNo,
              program: get("program") || row.program,
              kind: DOCUMENT_KINDS.includes(k) ? k : row.kind,
              extra: { ...row.extra, ...extra, ...(get("issueDate") ? { issueDate: get("issueDate") } : {}) },
            };
          }),
        );
        setTimeout(() => toast.success(`Details applied to ${pluralize(matched, "file")}.`), 0);
      },
      error: (err) => toast.error(`Could not read the CSV: ${err.message}`),
    });
  }

  function update(key: string, patch: Partial<Row>) {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  async function uploadRow(id: string, row: Row) {
    update(row.key, { status: "uploading", message: undefined });
    const { issueDate: rowDate, ...extra } = row.extra;
    const body = new FormData();
    body.set("file", row.file);
    body.set(
      "meta",
      JSON.stringify({
        fields: { ...extra, studentName: row.studentName.trim(), enrollmentNo: row.enrollmentNo.trim(), ...(row.program.trim() ? { program: row.program.trim() } : {}) },
        kind: row.kind || undefined,
        issueDate: rowDate || undefined,
      }),
    );
    try {
      const res = await api<{ document: { id: string } }>(`/api/batches/${id}/files`, { body });
      update(row.key, { status: "done", documentId: res.document.id });
    } catch (err) {
      update(row.key, { status: "error", message: errorMessage(err) });
    }
  }

  async function register() {
    if (incomplete.length) {
      toast.error("Every file needs a student name and enrollment number.");
      return;
    }
    setRunning(true);
    try {
      let id = batchId;
      if (!id) {
        const res = await api<{ batch: { id: string } }>("/api/batches/upload", { json: { name, kind, issueDate, notes: notes || undefined } });
        id = res.batch.id;
        setBatchId(id);
      }
      const queue = rows.filter((r) => r.status === "ready" || r.status === "error");
      let index = 0;
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
          while (index < queue.length) {
            const row = queue[index++]!;
            await uploadRow(id!, row);
          }
        }),
      );
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setRunning(false);
  }

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-line bg-surface px-5 py-4">
        <h2 className="mb-3 text-[0.9375rem] font-semibold">Batch details</h2>
        <div className="grid gap-4 sm:grid-cols-[1fr_14rem_11rem]">
          <Field label="Batch name" hint="e.g. Legacy degrees 2010–2015, archive box 14">
            {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} disabled={Boolean(batchId)} />}
          </Field>
          <Field label="Document type">
            {(id) => (
              <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)} disabled={Boolean(batchId)}>
                {DOCUMENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {DOCUMENT_KIND_LABELS[k]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Issue date">
            {(id) => <Input id={id} type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} disabled={Boolean(batchId)} />}
          </Field>
          <Field label="Internal notes (optional)" className="sm:col-span-3">
            {(id) => <Textarea id={id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} disabled={Boolean(batchId)} />}
          </Field>
        </div>
      </section>

      <section className="rounded-lg border border-line bg-surface">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <div>
            <h2 className="text-[0.9375rem] font-semibold">Scanned files</h2>
            <p className="text-[0.8125rem] text-muted">
              PDF, JPEG or PNG up to {maxMb} MB each. PDFs are kept byte-for-byte; images are placed on an A4 page.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" size="sm" onClick={sampleCsv}>
              <Download className="size-3.5" /> Sample details CSV
            </Button>
            <Button variant="secondary" size="sm" onClick={() => csvInput.current?.click()} disabled={rows.length === 0}>
              <FileSpreadsheet className="size-3.5" /> Fill details from CSV
            </Button>
            <Button size="sm" onClick={() => fileInput.current?.click()}>
              <FileUp className="size-3.5" /> Add files
            </Button>
          </div>
        </header>
        <input ref={fileInput} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} onChange={(e) => {
          if (e.target.files) addFiles(e.target.files);
          e.target.value = "";
        }} />
        <input ref={csvInput} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) applyCsv(f);
          e.target.value = "";
        }} />

        {rows.length === 0 ? (
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              addFiles(e.dataTransfer.files);
            }}
            className="m-5 flex w-[calc(100%-2.5rem)] flex-col items-center gap-1.5 rounded-md border border-dashed border-line-strong px-4 py-12 text-center hover:border-ink-300 hover:bg-ink-50/50"
          >
            <FileUp className="size-6 text-ink-700" aria-hidden />
            <span className="text-[0.8125rem] font-medium">Drop scanned marksheets or degrees here</span>
            <span className="text-xs text-muted">
              Name files like <code className="font-mono">GE21CS0045_Aarav_Sharma.pdf</code> and the details fill themselves in.
            </span>
          </button>
        ) : (
          <div
            className="overflow-x-auto"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              addFiles(e.dataTransfer.files);
            }}
          >
            <table className="w-full text-left text-[0.8125rem]">
              <thead>
                <tr className="bg-ink-50/60 text-xs text-muted">
                  <th className="px-4 py-2 font-medium">File</th>
                  <th className="px-2 py-2 font-medium">Student name</th>
                  <th className="px-2 py-2 font-medium">Enrollment no.</th>
                  <th className="px-2 py-2 font-medium">Programme</th>
                  <th className="px-2 py-2 font-medium">Type</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const locked = r.status === "done" || r.status === "uploading";
                  const cell = "h-8 w-full min-w-28 rounded border border-line px-2 text-[0.8125rem] focus:border-ink-600 focus:outline-none disabled:bg-canvas aria-[invalid=true]:border-void-600";
                  return (
                    <tr key={r.key} className="border-t border-line align-middle">
                      <td className="max-w-56 px-4 py-2">
                        <p className="truncate font-medium" title={r.file.name}>
                          {r.file.name}
                        </p>
                        <p className="text-xs text-muted">{formatBytes(r.file.size)}</p>
                      </td>
                      <td className="px-2 py-2">
                        <input aria-label="Student name" className={cell} value={r.studentName} disabled={locked} aria-invalid={!r.studentName.trim()} onChange={(e) => update(r.key, { studentName: e.target.value })} />
                      </td>
                      <td className="px-2 py-2">
                        <input aria-label="Enrollment number" className={cn(cell, "font-mono uppercase")} value={r.enrollmentNo} disabled={locked} aria-invalid={!r.enrollmentNo.trim()} onChange={(e) => update(r.key, { enrollmentNo: e.target.value })} />
                      </td>
                      <td className="px-2 py-2">
                        <input aria-label="Programme" className={cell} value={r.program} disabled={locked} onChange={(e) => update(r.key, { program: e.target.value })} />
                      </td>
                      <td className="px-2 py-2">
                        <select aria-label="Document type" className={cell} value={r.kind} disabled={locked} onChange={(e) => update(r.key, { kind: e.target.value as DocumentKind | "" })}>
                          <option value="">Batch default</option>
                          {DOCUMENT_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {DOCUMENT_KIND_LABELS[k]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-2">
                        {r.status === "ready" ? (
                          <button type="button" className="inline-flex items-center gap-1 text-xs text-muted hover:text-void-600" onClick={() => setRows((l) => l.filter((x) => x.key !== r.key))}>
                            <Trash2 className="size-3.5" /> Remove
                          </button>
                        ) : r.status === "uploading" ? (
                          <span className="inline-flex items-center gap-1 text-xs text-pending-700">
                            <Loader2 className="size-3.5 animate-spin" /> Uploading
                          </span>
                        ) : r.status === "done" ? (
                          <span className="inline-flex items-center gap-1 text-xs text-seal-700" title={r.documentId}>
                            <CheckCircle2 className="size-3.5" /> Added
                          </span>
                        ) : (
                          <span className="inline-flex items-start gap-1 text-xs text-void-600" title={r.message}>
                            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" /> <span className="line-clamp-2 max-w-48">{r.message}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {rows.length ? (
          <footer className="space-y-3 border-t border-line px-5 py-4">
            {batchId ? <Progress value={done} max={rows.length} /> : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[0.8125rem] text-muted">
                {batchId
                  ? `${done} of ${rows.length} added${failed ? `, ${failed} failed` : ""}. Registration on the blockchain continues in the background.`
                  : incomplete.length
                    ? `${pluralize(incomplete.length, "file")} still need a name and enrollment number.`
                    : `${pluralize(rows.length, "file")} ready. Each will be fingerprinted and registered on the blockchain.`}
              </p>
              <div className="flex gap-2">
                {batchId && done > 0 && !running ? (
                  <Link href={`/batches/${batchId}`} className={buttonClasses({ variant: failed ? "secondary" : "primary" })}>
                    Open batch and download QR codes
                  </Link>
                ) : null}
                {pending.length > 0 ? (
                  <Button onClick={register} loading={running} disabled={name.trim().length < 2 || incomplete.length > 0} variant={batchId ? "secondary" : "primary"}>
                    {batchId ? `Retry ${pluralize(pending.length, "file")}` : `Register ${pluralize(rows.length, "file")}`}
                  </Button>
                ) : null}
              </div>
            </div>
          </footer>
        ) : null}
      </section>
    </div>
  );
}
