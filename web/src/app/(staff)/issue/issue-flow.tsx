"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { Download, Eye, FileSpreadsheet, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { TemplateThumbnail } from "@/components/designer/canvas";
import { Button, buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/client";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Badge } from "@/components/ui/primitives";
import { DOCUMENT_KIND_LABELS, type DocumentKind } from "@/lib/constants";
import { api, apiBlob, errorMessage } from "@/lib/client/api";
import type { TemplateDefinition } from "@/lib/template/schema";
import { cn, formatBytes, pluralize } from "@/lib/utils";

type TemplateOption = { id: string; name: string; kind: DocumentKind; version: number; definition: TemplateDefinition };

type DryRun = {
  dryRun: true;
  valid: boolean;
  total: number;
  errors: { row: number | null; message: string }[];
  warnings: { row: number | null; message: string }[];
  matchedColumns: string[];
  ignoredColumns: string[];
  preview: { fields: Record<string, string>; subjects: Record<string, string>[] }[];
};

type Created = { dryRun: false; batchId: string; total: number };

function Step({ n, title, children, done }: { n: number; title: string; children: React.ReactNode; done?: boolean }) {
  return (
    <section className="rounded-lg border border-line bg-surface">
      <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
        <span className={cn("grid size-6 place-items-center rounded-full text-xs font-semibold", done ? "bg-seal-600 text-white" : "bg-ink-800 text-white")}>{n}</span>
        <h2 className="text-[0.9375rem] font-semibold">{title}</h2>
      </header>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export function IssueFlow({ templates, institution, initialTemplateId }: { templates: TemplateOption[]; institution: { name: string; address: string }; initialTemplateId?: string }) {
  const router = useRouter();
  const [templateId, setTemplateId] = useState(initialTemplateId && templates.some((t) => t.id === initialTemplateId) ? initialTemplateId : (templates[0]?.id ?? ""));
  const template = templates.find((t) => t.id === templateId) ?? null;
  const [mode, setMode] = useState<"csv" | "single">("csv");
  const [name, setName] = useState("");
  const [issueDate, setIssueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [csv, setCsv] = useState<File | null>(null);
  const [dry, setDry] = useState<DryRun | null>(null);
  const [checking, setChecking] = useState(false);
  const [creating, setCreating] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [subjects, setSubjects] = useState<Record<string, string>[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  const definition = template?.definition;
  const missingRequired = useMemo(
    () => (definition ? definition.fields.filter((f) => f.required && !fields[f.key]?.trim()).map((f) => f.label) : []),
    [definition, fields],
  );

  function chooseTemplate(id: string) {
    setTemplateId(id);
    setDry(null);
    setCsv(null);
    setFields({});
    setSubjects([]);
  }

  async function validateCsv(file: File) {
    if (!template) return;
    setCsv(file);
    setChecking(true);
    setDry(null);
    try {
      const body = new FormData();
      body.set("templateId", template.id);
      body.set("name", name || "Validation");
      body.set("issueDate", issueDate);
      body.set("dryRun", "1");
      body.set("csv", file);
      setDry(await api<DryRun>("/api/batches/generate", { body }));
    } catch (err) {
      toast.error(errorMessage(err));
      setCsv(null);
    }
    setChecking(false);
  }

  async function create() {
    if (!template) return;
    setCreating(true);
    try {
      let res: Created | DryRun;
      if (mode === "csv") {
        if (!csv) return;
        const body = new FormData();
        body.set("templateId", template.id);
        body.set("name", name);
        body.set("issueDate", issueDate);
        if (notes) body.set("notes", notes);
        body.set("csv", csv);
        res = await api<Created | DryRun>("/api/batches/generate", { body });
      } else {
        res = await api<Created>("/api/batches/generate", {
          json: { templateId: template.id, name, issueDate, notes: notes || undefined, records: [{ fields, subjects }] },
        });
      }
      if (res.dryRun) {
        setDry(res);
        toast.error("The file has problems. Fix them and upload it again.");
        setCreating(false);
        return;
      }
      toast.success(`${pluralize(res.total, "document")} queued for generation and blockchain registration.`);
      router.push(`/batches/${res.batchId}`);
    } catch (err) {
      toast.error(errorMessage(err));
      setCreating(false);
    }
  }

  async function previewSingle() {
    if (!template) return;
    try {
      const blob = await apiBlob("/api/templates/preview", { json: { definition: template.definition, kind: template.kind, data: { fields, subjects } } });
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  if (templates.length === 0) {
    return (
      <div className="rounded-lg border border-line bg-surface p-8 text-center">
        <p className="font-medium">No templates yet</p>
        <p className="mt-1 text-[0.8125rem] text-muted">Design a marksheet or degree template first, then come back to issue documents.</p>
        <Link href="/templates" className={buttonClasses({ className: "mt-4" })}>
          Go to templates
        </Link>
      </div>
    );
  }

  const ready = Boolean(template && name.trim().length >= 2 && issueDate && (mode === "csv" ? dry?.valid && csv : missingRequired.length === 0));

  return (
    <div className="space-y-5">
      <Step n={1} title="Choose a template" done={Boolean(template)}>
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" role="radiogroup" aria-label="Template">
          {templates.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                role="radio"
                aria-checked={t.id === templateId}
                onClick={() => chooseTemplate(t.id)}
                className={cn(
                  "w-full rounded-md border p-2 text-left",
                  t.id === templateId ? "border-ink-600 bg-ink-50 ring-2 ring-ink-100" : "border-line hover:border-ink-300",
                )}
              >
                <div className="flex h-28 items-center justify-center overflow-hidden rounded bg-canvas">
                  <TemplateThumbnail definition={t.definition} width={t.definition.page.orientation === "landscape" ? 140 : 78} institution={institution} />
                </div>
                <p className="mt-2 truncate text-[0.8125rem] font-medium">{t.name}</p>
                <p className="text-xs text-muted">
                  {DOCUMENT_KIND_LABELS[t.kind]}, version {t.version}
                </p>
              </button>
            </li>
          ))}
        </ul>
      </Step>

      {template && definition ? (
        <Step n={2} title="Add student data" done={mode === "csv" ? Boolean(dry?.valid) : missingRequired.length === 0}>
          <div className="mb-4 inline-flex rounded-md border border-line-strong p-0.5" role="tablist">
            {(["csv", "single"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={cn("rounded px-3 py-1.5 text-[0.8125rem] font-medium", mode === m ? "bg-ink-800 text-white" : "text-muted hover:bg-ink-50")}
              >
                {m === "csv" ? "Many students (CSV)" : "One student"}
              </button>
            ))}
          </div>

          {mode === "csv" ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-3 text-[0.8125rem] text-muted">
                <a href={`/api/templates/${template.id}/sample-csv`} className={buttonClasses({ variant: "secondary", size: "sm" })}>
                  <Download className="size-3.5" aria-hidden /> Download CSV with the right columns
                </a>
                <span>
                  One row per student{definition.subjectFields.length ? ", or one row per student per subject for marksheets" : ""}. Save Excel sheets as CSV UTF-8.
                </span>
              </div>
              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const f = e.dataTransfer.files[0];
                  if (f) void validateCsv(f);
                }}
                className="flex w-full items-center gap-3 rounded-md border border-dashed border-line-strong px-4 py-5 text-left hover:border-ink-300 hover:bg-ink-50/50"
              >
                {checking ? <Loader2 className="size-5 animate-spin text-ink-700" /> : <FileSpreadsheet className="size-5 text-ink-700" />}
                <span>
                  <span className="block text-[0.8125rem] font-medium">{csv ? `${csv.name} (${formatBytes(csv.size)})` : "Drop the CSV here or choose a file"}</span>
                  <span className="block text-xs text-muted">{checking ? "Checking every row…" : "Nothing is created until you confirm in step 3."}</span>
                </span>
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                tabIndex={-1}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void validateCsv(f);
                  e.target.value = "";
                }}
              />
              {dry ? <DryRunReport dry={dry} definition={definition} /> : null}
            </div>
          ) : (
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                {definition.fields.map((f) => (
                  <Field key={f.key} label={`${f.label}${f.required ? "" : " (optional)"}`}>
                    {(id) => (
                      <Input id={id} value={fields[f.key] ?? ""} placeholder={f.sample} onChange={(e) => setFields((v) => ({ ...v, [f.key]: e.target.value }))} />
                    )}
                  </Field>
                ))}
              </div>
              {definition.subjectFields.length ? (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[0.8125rem] font-medium">Subjects</p>
                    <Button variant="secondary" size="sm" onClick={() => setSubjects((s) => [...s, {}])}>
                      <Plus className="size-3.5" /> Add subject
                    </Button>
                  </div>
                  <div className="overflow-x-auto rounded-md border border-line">
                    <table className="w-full text-[0.8125rem]">
                      <thead>
                        <tr className="bg-ink-50/60 text-left text-xs text-muted">
                          {definition.subjectFields.map((s) => (
                            <th key={s.key} className="px-2 py-2 font-medium">
                              {s.label}
                            </th>
                          ))}
                          <th className="w-10" />
                        </tr>
                      </thead>
                      <tbody>
                        {subjects.map((row, i) => (
                          <tr key={i} className="border-t border-line">
                            {definition.subjectFields.map((s) => (
                              <td key={s.key} className="p-1">
                                <input
                                  aria-label={s.label}
                                  className="h-8 w-full min-w-24 rounded border border-line px-2 text-[0.8125rem] focus:border-ink-600 focus:outline-none"
                                  value={row[s.key] ?? ""}
                                  onChange={(e) => setSubjects((list) => list.map((r, j) => (j === i ? { ...r, [s.key]: e.target.value } : r)))}
                                />
                              </td>
                            ))}
                            <td className="p-1 text-center">
                              <button type="button" aria-label="Remove subject" className="rounded p-1 text-muted hover:bg-ink-50" onClick={() => setSubjects((l) => l.filter((_, j) => j !== i))}>
                                <Trash2 className="size-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                        {subjects.length === 0 ? (
                          <tr>
                            <td colSpan={definition.subjectFields.length + 1} className="px-3 py-4 text-center text-xs text-muted">
                              No subjects yet.
                            </td>
                          </tr>
                        ) : null}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
              <Button variant="secondary" size="sm" onClick={previewSingle}>
                <Eye className="size-3.5" /> Preview as specimen
              </Button>
            </div>
          )}
        </Step>
      ) : null}

      {template ? (
        <Step n={3} title="Issue">
          <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
            <Field label="Batch name" hint="Shown in the register, e.g. B.Tech CSE degrees, convocation 2026">
              {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} />}
            </Field>
            <Field label="Issue date">
              {(id) => <Input id={id} type="date" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />}
            </Field>
            <Field label="Internal notes (optional)" className="sm:col-span-2">
              {(id) => <Textarea id={id} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />}
            </Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-[0.8125rem] text-muted">
              {mode === "csv" && dry?.valid
                ? `${pluralize(dry.total, "document")} will be generated, each with its own verification QR, and registered on the blockchain.`
                : mode === "single" && missingRequired.length
                  ? `Still needed: ${missingRequired.join(", ")}.`
                  : "Generated PDFs are fingerprinted (SHA-256) and the fingerprints written to the blockchain."}
            </p>
            <Button onClick={create} loading={creating} disabled={!ready}>
              <Upload className="size-4" aria-hidden />
              {mode === "csv" && dry?.valid ? `Generate and register ${pluralize(dry.total, "document")}` : "Generate and register"}
            </Button>
          </div>
        </Step>
      ) : null}

      <Dialog
        open={previewUrl !== null}
        onClose={() => {
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          setPreviewUrl(null);
        }}
        title="Specimen"
        description="A watermarked preview. Nothing has been registered."
        size="xl"
      >
        {previewUrl ? <iframe src={previewUrl} title="Specimen PDF" className="h-[70dvh] w-full rounded-md border border-line" /> : null}
      </Dialog>
    </div>
  );
}

function DryRunReport({ dry, definition }: { dry: DryRun; definition: TemplateDefinition }) {
  const columns = definition.fields.slice(0, 5);
  return (
    <div className="space-y-3">
      <div className={cn("rounded-md px-4 py-3 text-[0.8125rem]", dry.valid ? "bg-seal-50 text-seal-800" : "bg-void-50 text-void-700")}>
        {dry.valid
          ? `Ready: ${pluralize(dry.total, "document")} found. Columns used: ${dry.matchedColumns.join(", ")}.`
          : `${pluralize(dry.errors.length, "problem")} found. Fix the file and upload it again.`}
      </div>
      {dry.errors.length ? (
        <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-void-100 p-3 text-[0.8125rem]">
          {dry.errors.map((e, i) => (
            <li key={i}>
              {e.row ? <Badge tone="void">Row {e.row}</Badge> : null} <span className="text-text">{e.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {dry.warnings.length ? (
        <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-pending-100 p-3 text-[0.8125rem]">
          {dry.warnings.map((w, i) => (
            <li key={i}>
              {w.row ? <Badge tone="pending">Row {w.row}</Badge> : null} <span className="text-text">{w.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {dry.valid && dry.preview.length ? (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-left text-[0.8125rem]">
            <thead>
              <tr className="bg-ink-50/60 text-xs text-muted">
                {columns.map((c) => (
                  <th key={c.key} className="px-3 py-2 font-medium">
                    {c.label}
                  </th>
                ))}
                {definition.subjectFields.length ? <th className="px-3 py-2 font-medium">Subjects</th> : null}
              </tr>
            </thead>
            <tbody>
              {dry.preview.map((r, i) => (
                <tr key={i} className="border-t border-line">
                  {columns.map((c) => (
                    <td key={c.key} className="px-3 py-2">
                      {r.fields[c.key] ?? <span className="text-faint">—</span>}
                    </td>
                  ))}
                  {definition.subjectFields.length ? <td className="tabular px-3 py-2">{r.subjects.length}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
          {dry.total > dry.preview.length ? <p className="border-t border-line px-3 py-2 text-xs text-muted">and {dry.total - dry.preview.length} more</p> : null}
        </div>
      ) : null}
    </div>
  );
}
