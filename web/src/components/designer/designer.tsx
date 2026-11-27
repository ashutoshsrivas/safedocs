"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, Eye, FileText, Grid3x3, Maximize, Redo2, Save, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/client";
import { DOCUMENT_KIND_LABELS, DOCUMENT_KINDS, type DocumentKind } from "@/lib/constants";
import { api, apiBlob, errorMessage } from "@/lib/client/api";
import { createElement, newElementId } from "@/lib/template/presets";
import { pageDimensions, type TemplateDefinition, type TemplateElement, type TemplateElementType } from "@/lib/template/schema";
import { cn } from "@/lib/utils";
import { sampleSubjects, sampleSystemValues, TemplateCanvas, type DragMode } from "./canvas";
import { AddPalette, ElementPanel, FieldsPanel, LayersPanel, PagePanel, type AssetInfo } from "./panels";
import { updateElement, useDefinitionHistory } from "./state";

type Props = {
  template: { id: string; name: string; description: string; kind: DocumentKind; version: number; definition: TemplateDefinition };
  institution: { name: string; address: string };
  docIdPrefix: string;
  canEdit: boolean;
};

type DragState = {
  id: string;
  mode: DragMode;
  startX: number;
  startY: number;
  orig: { x: number; y: number; w: number; h: number };
  before: TemplateDefinition;
  moved: boolean;
};

const SNAP = 0.5;
const snap = (v: number, on: boolean) => (on ? Math.round(v / SNAP) * SNAP : Math.round(v * 100) / 100);

export function Designer({ template, institution, docIdPrefix, canEdit }: Props) {
  const history = useDefinitionHistory(template.definition);
  const { definition, set } = history;
  const [name, setName] = useState(template.name);
  const [kind, setKind] = useState<DocumentKind>(template.kind);
  const [metaDirty, setMetaDirty] = useState(false);
  const [version, setVersion] = useState(template.version);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<"element" | "page" | "data">("page");
  const [zoom, setZoom] = useState(1);
  const [fitScale, setFitScale] = useState(3);
  const [raw, setRaw] = useState(false);
  const [grid, setGrid] = useState(false);
  const [assets, setAssets] = useState<AssetInfo[]>([]);
  const [saving, setSaving] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);

  const dims = pageDimensions(definition.page);
  const scale = fitScale * zoom;
  const dirty = history.dirty || metaDirty;
  const selected = definition.elements.find((e) => e.id === selectedId) ?? null;

  // Fit page to the viewport.
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const measure = () => {
      const w = node.clientWidth - 64;
      const h = node.clientHeight - 64;
      setFitScale(Math.max(1, Math.min(w / dims.width, h / dims.height)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    return () => ro.disconnect();
  }, [dims.width, dims.height]);

  useEffect(() => {
    api<{ assets: AssetInfo[] }>("/api/assets")
      .then((r) => setAssets(r.assets))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const ctx = useMemo(
    () => ({
      fields: Object.fromEntries(definition.fields.map((f) => [f.key, f.sample || f.label])),
      system: sampleSystemValues(institution, docIdPrefix),
    }),
    [definition.fields, institution, docIdPrefix],
  );
  const subjects = useMemo(() => sampleSubjects(definition), [definition]);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) setTab("element");
  }, []);

  const updateSelected = useCallback(
    (patch: Partial<TemplateElement>, coalesceKey?: string) => {
      if (!selectedId) return;
      set(updateElement(definition, selectedId, patch), { coalesceKey });
    },
    [definition, selectedId, set],
  );

  const addElement = useCallback(
    (type: TemplateElementType, content?: string) => {
      const base = createElement(type, { x: 0, y: 0 });
      const el = { ...base, x: Math.round((dims.width - base.w) / 2), y: Math.round((dims.height - base.h) / 2) } as TemplateElement;
      if (content && el.type === "text") el.content = content;
      set({ ...definition, elements: [...definition.elements, el] });
      select(el.id);
    },
    [definition, dims.width, dims.height, set, select],
  );

  const duplicate = useCallback(() => {
    if (!selected) return;
    const copy = { ...structuredClone(selected), id: newElementId(), x: selected.x + 4, y: selected.y + 4, name: selected.name ? `${selected.name} copy` : undefined };
    set({ ...definition, elements: [...definition.elements, copy] });
    select(copy.id);
  }, [definition, selected, set, select]);

  const remove = useCallback(
    (id: string) => {
      set({ ...definition, elements: definition.elements.filter((e) => e.id !== id) });
      if (id === selectedId) {
        setSelectedId(null);
        setTab("page");
      }
    },
    [definition, selectedId, set],
  );

  const moveLayer = useCallback(
    (id: string, dir: 1 | -1) => {
      const i = definition.elements.findIndex((e) => e.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= definition.elements.length) return;
      const elements = [...definition.elements];
      [elements[i], elements[j]] = [elements[j]!, elements[i]!];
      set({ ...definition, elements });
    },
    [definition, set],
  );

  // Drag / resize ------------------------------------------------------------
  const onElementPointerDown = useCallback(
    (e: React.PointerEvent, id: string, mode: DragMode) => {
      if (e.button !== 0) return;
      const el = definition.elements.find((x) => x.id === id);
      if (!el) return;
      e.preventDefault();
      select(id);
      if (el.locked || !canEdit) return;
      drag.current = { id, mode, startX: e.clientX, startY: e.clientY, orig: { x: el.x, y: el.y, w: el.w, h: el.h }, before: definition, moved: false };
    },
    [definition, select, canEdit],
  );

  useEffect(() => {
    function onMove(e: PointerEvent) {
      const d = drag.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / scale;
      const dy = (e.clientY - d.startY) / scale;
      if (!d.moved && Math.abs(dx) < 0.3 && Math.abs(dy) < 0.3) return;
      d.moved = true;
      const on = !e.altKey;
      let { x, y, w, h } = d.orig;
      if (d.mode === "move") {
        x = snap(d.orig.x + dx, on);
        y = snap(d.orig.y + dy, on);
      } else {
        if (d.mode.includes("e")) w = Math.max(1, snap(d.orig.w + dx, on));
        if (d.mode.includes("s")) h = Math.max(0.5, snap(d.orig.h + dy, on));
        if (d.mode.includes("w")) {
          const nw = Math.max(1, snap(d.orig.w - dx, on));
          x = d.orig.x + (d.orig.w - nw);
          w = nw;
        }
        if (d.mode.includes("n")) {
          const nh = Math.max(0.5, snap(d.orig.h - dy, on));
          y = d.orig.y + (d.orig.h - nh);
          h = nh;
        }
        if (e.shiftKey && (d.mode.length === 2)) {
          const ratio = d.orig.w / d.orig.h;
          h = w / ratio;
        }
      }
      set(updateElement(d.before, d.id, { x, y, w, h }), { record: false });
    }
    function onUp() {
      const d = drag.current;
      drag.current = null;
      if (d?.moved) history.record(d.before);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [scale, set, history]);

  // Save / preview -------------------------------------------------------------
  const save = useCallback(async () => {
    if (!canEdit || saving) return;
    setSaving(true);
    try {
      const res = await api<{ template: { version: number } }>(`/api/templates/${template.id}`, {
        method: "PUT",
        json: { name, kind, definition, expectedVersion: version },
      });
      setVersion(res.template.version);
      history.markSaved();
      setMetaDirty(false);
      toast.success(res.template.version > version ? `Saved as version ${res.template.version}.` : "Saved.");
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setSaving(false);
  }, [canEdit, saving, template.id, name, kind, definition, version, history]);

  const preview = useCallback(async () => {
    setPreviewing(true);
    try {
      const blob = await apiBlob("/api/templates/preview", { json: { definition, kind } });
      setPreviewUrl((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(blob);
      });
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setPreviewing(false);
  }, [definition, kind]);

  // Keyboard shortcuts ------------------------------------------------------
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement;
      const typing = target.closest("input, textarea, select, [contenteditable=true]");
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
        return;
      }
      if (typing) return;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) history.redo();
        else history.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        history.redo();
        return;
      }
      if (!selected || !canEdit) return;
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicate();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        remove(selected.id);
      } else if (e.key === "Escape") {
        setSelectedId(null);
        setTab("page");
      } else if (e.key.startsWith("Arrow") && !selected.locked) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 0.5;
        const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key] as [number, number] | undefined;
        if (delta) updateSelected({ x: selected.x + delta[0], y: selected.y + delta[1] }, `${selected.id}:nudge`);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, canEdit, duplicate, remove, updateSelected, history, save]);

  const tabs = [
    { id: "element" as const, label: "Element", disabled: !selected },
    { id: "page" as const, label: "Page" },
    { id: "data" as const, label: "Data fields" },
  ];

  return (
    <div className="flex h-dvh flex-col bg-canvas lg:h-dvh">
      {/* Toolbar */}
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2">
        <Link href="/templates" className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[0.8125rem] text-muted hover:bg-ink-50 hover:text-ink-800">
          <ChevronLeft className="size-4" aria-hidden /> Templates
        </Link>
        <div className="h-5 w-px bg-line" aria-hidden />
        <input
          value={name}
          disabled={!canEdit}
          onChange={(e) => {
            setName(e.target.value);
            setMetaDirty(true);
          }}
          aria-label="Template name"
          className="h-8 w-56 min-w-0 rounded-md border border-transparent px-2 text-sm font-semibold text-ink-900 hover:border-line focus:border-ink-600 focus:outline-none"
        />
        <select
          value={kind}
          disabled={!canEdit}
          onChange={(e) => {
            setKind(e.target.value as DocumentKind);
            setMetaDirty(true);
          }}
          aria-label="Document type"
          className="h-8 rounded-md border border-line bg-white px-2 text-xs"
        >
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {DOCUMENT_KIND_LABELS[k]}
            </option>
          ))}
        </select>
        <span className={cn("text-xs", dirty ? "text-pending-700" : "text-faint")}>{dirty ? "Unsaved changes" : `Version ${version}`}</span>

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="icon" title="Undo (Ctrl+Z)" aria-label="Undo" onClick={history.undo} disabled={!history.canUndo}>
            <Undo2 className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" onClick={history.redo} disabled={!history.canRedo}>
            <Redo2 className="size-4" />
          </Button>
          <div className="mx-1 h-5 w-px bg-line" aria-hidden />
          <Button variant="ghost" size="icon" title="Zoom out" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}>
            <ZoomOut className="size-4" />
          </Button>
          <button type="button" className="tabular w-12 text-center text-xs text-muted hover:text-ink-800" onClick={() => setZoom(1)} title="Fit to screen">
            {Math.round(zoom * 100)}%
          </button>
          <Button variant="ghost" size="icon" title="Zoom in" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
            <ZoomIn className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" title="Fit to screen" aria-label="Fit to screen" onClick={() => setZoom(1)}>
            <Maximize className="size-4" />
          </Button>
          <Button variant="ghost" size="icon" title="Grid (10 mm)" aria-label="Toggle grid" aria-pressed={grid} onClick={() => setGrid((g) => !g)} className={grid ? "bg-ink-50" : ""}>
            <Grid3x3 className="size-4" />
          </Button>
          <Button variant="ghost" size="sm" aria-pressed={raw} onClick={() => setRaw((r) => !r)} className={raw ? "bg-ink-50" : ""} title="Show {{field}} names instead of sample values">
            <FileText className="size-4" /> {raw ? "Field names" : "Sample data"}
          </Button>
          <div className="mx-1 h-5 w-px bg-line" aria-hidden />
          <Button variant="secondary" size="sm" onClick={preview} loading={previewing}>
            <Eye className="size-4" /> Preview PDF
          </Button>
          {canEdit ? (
            <Button size="sm" onClick={save} loading={saving} disabled={!dirty}>
              <Save className="size-4" /> Save
            </Button>
          ) : null}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* Left: add + layers */}
        {canEdit ? (
          <aside className="hidden w-60 shrink-0 overflow-y-auto border-r border-line bg-surface md:block">
            <AddPalette fields={definition.fields} onAdd={(t) => addElement(t)} onAddField={(key) => addElement("text", `{{${key}}}`)} />
            <LayersPanel
              elements={definition.elements}
              selectedId={selectedId}
              onSelect={select}
              onChange={(id, patch) => set(updateElement(definition, id, patch))}
              onMove={moveLayer}
              onDelete={remove}
            />
            <p className="px-4 py-3 text-[11px] leading-relaxed text-faint">
              Drag to move, handles to resize. Arrow keys nudge 0.5 mm (Shift for 5 mm). Hold Alt to disable snapping, Shift on a corner to keep proportions.
            </p>
          </aside>
        ) : null}

        {/* Canvas */}
        <div ref={viewport} className="relative min-w-0 flex-1 overflow-auto" onPointerDown={(e) => e.target === e.currentTarget && select(null)}>
          <div className="flex min-h-full min-w-full items-center justify-center p-8" onPointerDown={(e) => e.target === e.currentTarget && select(null)}>
            <TemplateCanvas
              definition={definition}
              scale={scale}
              ctx={ctx}
              subjects={subjects}
              qrText={`https://verify.example/v/${docIdPrefix}-SAMPLE`}
              raw={raw}
              selectedId={selectedId}
              onElementPointerDown={onElementPointerDown}
              onBackgroundPointerDown={() => select(null)}
              showGrid={grid}
            />
          </div>
        </div>

        {/* Right: properties */}
        <aside className="hidden w-76 shrink-0 flex-col border-l border-line bg-surface sm:flex">
          <div className="flex border-b border-line" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                disabled={t.disabled}
                onClick={() => setTab(t.id)}
                className={cn(
                  "flex-1 border-b-2 px-2 py-2.5 text-xs font-medium",
                  tab === t.id ? "border-ink-800 text-ink-900" : "border-transparent text-muted hover:text-ink-800 disabled:text-faint disabled:hover:text-faint",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          <fieldset disabled={!canEdit} className="min-h-0 flex-1 overflow-y-auto">
            {tab === "element" && selected ? (
              <ElementPanel
                el={selected}
                definition={definition}
                assets={assets}
                onAssetUploaded={(a) => setAssets((list) => [a, ...list])}
                update={updateSelected}
                onDuplicate={duplicate}
                onDelete={() => remove(selected.id)}
              />
            ) : tab === "data" ? (
              <FieldsPanel definition={definition} onChange={(def, k) => set(def, { coalesceKey: k })} />
            ) : (
              <PagePanel
                definition={definition}
                onChange={(def, k) => set(def, { coalesceKey: k })}
                assets={assets}
                onAssetUploaded={(a) => setAssets((list) => [a, ...list])}
              />
            )}
          </fieldset>
        </aside>
      </div>

      <Dialog
        open={previewUrl !== null}
        onClose={() => {
          if (previewUrl) URL.revokeObjectURL(previewUrl);
          setPreviewUrl(null);
        }}
        title="Specimen PDF"
        description="Rendered by the same engine that issues documents. The watermark only appears on specimens."
        size="xl"
      >
        {previewUrl ? <iframe src={previewUrl} title="Specimen PDF" className="h-[70dvh] w-full rounded-md border border-line" /> : null}
      </Dialog>
    </div>
  );
}
