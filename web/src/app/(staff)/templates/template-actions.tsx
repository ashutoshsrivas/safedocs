"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Copy, Plus } from "lucide-react";
import { toast } from "sonner";
import { TemplateThumbnail } from "@/components/designer/canvas";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/client";
import { Field, Input, Select } from "@/components/ui/form";
import { DOCUMENT_KIND_LABELS, DOCUMENT_KINDS, type DocumentKind } from "@/lib/constants";
import { api, errorMessage } from "@/lib/client/api";
import { TEMPLATE_PRESETS } from "@/lib/template/presets";
import { cn } from "@/lib/utils";

export function NewTemplateButton({ institution }: { institution: { name: string; address: string } }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [presetId, setPresetId] = useState(TEMPLATE_PRESETS[0]!.id);
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DocumentKind>(TEMPLATE_PRESETS[0]!.kind);
  const [busy, setBusy] = useState(false);
  const presets = useMemo(() => TEMPLATE_PRESETS.map((p) => ({ ...p, definition: p.build() })), []);

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden /> New template
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="New template"
        description="Start from a layout and adjust it in the designer."
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={busy}
              disabled={name.trim().length < 2}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api<{ template: { id: string } }>("/api/templates", { json: { name, kind, presetId } });
                  router.push(`/templates/${res.template.id}`);
                } catch (err) {
                  toast.error(errorMessage(err));
                  setBusy(false);
                }
              }}
            >
              Create and open designer
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-[1fr_14rem]">
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-3" role="radiogroup" aria-label="Starting layout">
            {presets.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={presetId === p.id}
                  onClick={() => {
                    setPresetId(p.id);
                    setKind(p.kind);
                  }}
                  className={cn(
                    "w-full rounded-md border p-2 text-left transition-colors",
                    presetId === p.id ? "border-ink-600 bg-ink-50 ring-2 ring-ink-100" : "border-line hover:border-ink-300",
                  )}
                >
                  <div className="flex h-32 items-center justify-center overflow-hidden rounded bg-canvas">
                    <TemplateThumbnail definition={p.definition} width={p.definition.page.orientation === "landscape" ? 150 : 88} institution={institution} />
                  </div>
                  <p className="mt-2 text-[0.8125rem] font-medium">{p.name}</p>
                  <p className="text-xs leading-snug text-muted">{p.description}</p>
                </button>
              </li>
            ))}
          </ul>
          <div className="space-y-4">
            <Field label="Template name" hint="For example: B.Tech degree 2026">
              {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} autoFocus />}
            </Field>
            <Field label="Document type">
              {(id) => (
                <Select id={id} value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>
                  {DOCUMENT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {DOCUMENT_KIND_LABELS[k]}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        </div>
      </Dialog>
    </>
  );
}

export function TemplateCardActions({ id, archived }: { id: string; archived: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  async function act(action: "duplicate" | "archive" | "restore") {
    setBusy(action);
    try {
      const res = await api<{ template?: { id: string } }>(`/api/templates/${id}`, { json: { action } });
      if (action === "duplicate" && res.template) {
        toast.success("Template duplicated.");
        router.push(`/templates/${res.template.id}`);
        return;
      }
      toast.success(action === "archive" ? "Template archived." : "Template restored.");
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setBusy(null);
  }
  return (
    <div className="flex gap-1">
      <Button variant="ghost" size="sm" onClick={() => act("duplicate")} loading={busy === "duplicate"} title="Duplicate">
        <Copy className="size-3.5" aria-hidden /> Duplicate
      </Button>
      <Button variant="ghost" size="sm" onClick={() => act(archived ? "restore" : "archive")} loading={busy === "archive" || busy === "restore"}>
        {archived ? <ArchiveRestore className="size-3.5" aria-hidden /> : <Archive className="size-3.5" aria-hidden />}
        {archived ? "Restore" : "Archive"}
      </Button>
    </div>
  );
}

export function Thumb(props: React.ComponentProps<typeof TemplateThumbnail>) {
  return <TemplateThumbnail {...props} />;
}
