"use client";

import { useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Circle,
  Copy,
  Eye,
  EyeOff,
  ImageIcon,
  Lock,
  Minus,
  Plus,
  QrCode,
  Square,
  Table2,
  Trash2,
  Type,
  Unlock,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { CORE_FIELDS } from "@/lib/constants";
import { api, errorMessage } from "@/lib/client/api";
import { FORMATTERS, SYSTEM_PLACEHOLDERS } from "@/lib/template/placeholders";
import {
  PAGE_SIZES,
  pageDimensions,
  STANDARD_FONT_LABELS,
  STANDARD_FONTS,
  type FontFamily,
  type PageSize,
  type TemplateDefinition,
  type TemplateElement,
  type TemplateElementType,
} from "@/lib/template/schema";
import { cn } from "@/lib/utils";
import { ColorInput, inputCls, NumberInput, Row, Section, Segmented, Toggle } from "./controls";

export type AssetInfo = { id: string; kind: "IMAGE" | "FONT"; name: string; mimeType: string; size: number };

type Update = (patch: Partial<TemplateElement>, coalesceKey?: string) => void;

const TYPE_LABELS: Record<TemplateElementType, string> = {
  text: "Text",
  image: "Image",
  qr: "Verification QR",
  rect: "Rectangle",
  ellipse: "Ellipse",
  line: "Line",
  table: "Marks table",
};

export const TYPE_ICONS: Record<TemplateElementType, React.ComponentType<{ className?: string }>> = {
  text: Type,
  image: ImageIcon,
  qr: QrCode,
  rect: Square,
  ellipse: Circle,
  line: Minus,
  table: Table2,
};

export function elementLabel(el: TemplateElement): string {
  if (el.name) return el.name;
  if (el.type === "text") return el.content.slice(0, 40) || "Text";
  return TYPE_LABELS[el.type];
}

// ---------------------------------------------------------------------------
// Add elements
// ---------------------------------------------------------------------------

export function AddPalette({ onAdd, onAddField, fields }: { onAdd: (t: TemplateElementType) => void; onAddField: (key: string) => void; fields: TemplateDefinition["fields"] }) {
  const items: TemplateElementType[] = ["text", "image", "qr", "table", "rect", "ellipse", "line"];
  return (
    <Section title="Add">
      <div className="grid grid-cols-2 gap-1.5">
        {items.map((t) => {
          const Icon = TYPE_ICONS[t];
          return (
            <button
              key={t}
              type="button"
              onClick={() => onAdd(t)}
              className="flex h-8 items-center gap-1.5 rounded-md border border-line bg-white px-2 text-xs text-text hover:border-ink-300 hover:bg-ink-50"
            >
              <Icon className="size-3.5 text-ink-700" aria-hidden />
              {TYPE_LABELS[t]}
            </button>
          );
        })}
      </div>
      <select
        className={inputCls}
        value=""
        onChange={(e) => {
          if (e.target.value) onAddField(e.target.value);
        }}
        aria-label="Add a data field"
      >
        <option value="">Add a data field…</option>
        <optgroup label="Template fields">
          {fields.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="System values">
          {SYSTEM_PLACEHOLDERS.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </optgroup>
      </select>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------------

export function LayersPanel({
  elements,
  selectedId,
  onSelect,
  onChange,
  onMove,
  onDelete,
}: {
  elements: TemplateElement[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onChange: (id: string, patch: Partial<TemplateElement>) => void;
  onMove: (id: string, dir: 1 | -1) => void;
  onDelete: (id: string) => void;
}) {
  const ordered = [...elements].reverse();
  return (
    <Section title={`Layers (${elements.length})`}>
      <ul className="-mx-1 max-h-80 space-y-px overflow-y-auto">
        {ordered.map((el) => {
          const Icon = TYPE_ICONS[el.type];
          const selected = el.id === selectedId;
          return (
            <li key={el.id}>
              <div
                className={cn(
                  "group flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs",
                  selected ? "bg-ink-100 text-ink-900" : "hover:bg-ink-50",
                  el.hidden && "opacity-50",
                )}
              >
                <button type="button" onClick={() => onSelect(el.id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                  <Icon className="size-3.5 shrink-0 text-faint" aria-hidden />
                  <span className="truncate">{elementLabel(el)}</span>
                </button>
                <div className={cn("flex items-center gap-0.5", !selected && "opacity-0 group-hover:opacity-100 focus-within:opacity-100")}>
                  <IconButton label="Bring forward" onClick={() => onMove(el.id, 1)} icon={ArrowUp} />
                  <IconButton label="Send backward" onClick={() => onMove(el.id, -1)} icon={ArrowDown} />
                  <IconButton label={el.hidden ? "Show" : "Hide"} onClick={() => onChange(el.id, { hidden: !el.hidden })} icon={el.hidden ? EyeOff : Eye} />
                  <IconButton label={el.locked ? "Unlock" : "Lock"} onClick={() => onChange(el.id, { locked: !el.locked })} icon={el.locked ? Lock : Unlock} />
                  <IconButton label="Delete" onClick={() => onDelete(el.id)} icon={Trash2} />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function IconButton({ label, onClick, icon: Icon }: { label: string; onClick: () => void; icon: React.ComponentType<{ className?: string }> }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="rounded p-0.5 text-muted hover:bg-white hover:text-ink-800">
      <Icon className="size-3.5" />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Asset picker
// ---------------------------------------------------------------------------

export function AssetPicker({
  assets,
  value,
  onChange,
  onUploaded,
  kind,
}: {
  assets: AssetInfo[];
  value: string | null;
  onChange: (id: string | null) => void;
  onUploaded: (asset: AssetInfo) => void;
  kind: "IMAGE" | "FONT";
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const list = assets.filter((a) => a.kind === kind);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const body = new FormData();
      body.set("file", file);
      const res = await api<{ asset: AssetInfo }>("/api/assets", { body });
      onUploaded(res.asset);
      onChange(res.asset.id);
      toast.success(`${file.name} uploaded.`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      {kind === "IMAGE" ? (
        <div className="grid max-h-44 grid-cols-3 gap-1.5 overflow-y-auto">
          {list.map((a) => (
            <button
              key={a.id}
              type="button"
              title={a.name}
              onClick={() => onChange(a.id)}
              className={cn(
                "aspect-square overflow-hidden rounded-md border bg-[repeating-conic-gradient(#f2f5fa_0_25%,#fff_0_50%)] bg-[length:12px_12px] p-1",
                value === a.id ? "border-ink-600 ring-2 ring-ink-100" : "border-line hover:border-ink-300",
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- private asset served by our API */}
              <img src={`/api/assets/${a.id}`} alt={a.name} className="h-full w-full object-contain" />
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-line-strong bg-white text-xs font-medium text-ink-800 hover:bg-ink-50"
        >
          <Upload className="size-3.5" aria-hidden />
          {busy ? "Uploading…" : kind === "IMAGE" ? "Upload PNG or JPEG" : "Upload TTF or OTF"}
        </button>
        {value && kind === "IMAGE" ? (
          <button type="button" onClick={() => onChange(null)} className="h-8 rounded-md px-2 text-xs text-muted hover:bg-ink-50">
            Remove
          </button>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        accept={kind === "IMAGE" ? "image/png,image/jpeg" : ".ttf,.otf,font/ttf,font/otf"}
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

function FontSelect({ value, onChange, assets, onUploaded }: { value: FontFamily; onChange: (v: FontFamily) => void; assets: AssetInfo[]; onUploaded: (a: AssetInfo) => void }) {
  const fonts = assets.filter((a) => a.kind === "FONT");
  return (
    <div className="space-y-1.5">
      <select className={inputCls} value={value} onChange={(e) => onChange(e.target.value as FontFamily)}>
        {STANDARD_FONTS.map((f) => (
          <option key={f} value={f}>
            {STANDARD_FONT_LABELS[f]}
          </option>
        ))}
        {fonts.length ? (
          <optgroup label="Uploaded fonts">
            {fonts.map((f) => (
              <option key={f.id} value={`asset:${f.id}`}>
                {f.name}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
      <AssetPicker kind="FONT" assets={assets} value={null} onChange={(id) => id && onChange(`asset:${id}`)} onUploaded={onUploaded} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Element properties
// ---------------------------------------------------------------------------

export function ElementPanel({
  el,
  definition,
  assets,
  onAssetUploaded,
  update,
  onDuplicate,
  onDelete,
}: {
  el: TemplateElement;
  definition: TemplateDefinition;
  assets: AssetInfo[];
  onAssetUploaded: (a: AssetInfo) => void;
  update: Update;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const page = pageDimensions(definition.page);
  const key = (field: string) => `${el.id}:${field}`;

  return (
    <div>
      <Section
        title={TYPE_LABELS[el.type]}
        actions={
          <div className="flex gap-0.5">
            <IconButton label="Duplicate (Ctrl+D)" onClick={onDuplicate} icon={Copy} />
            <IconButton label="Delete (Del)" onClick={onDelete} icon={Trash2} />
          </div>
        }
      >
        <Row label="Name">
          <input className={inputCls} value={el.name ?? ""} placeholder={elementLabel(el)} onChange={(e) => update({ name: e.target.value || undefined }, key("name"))} />
        </Row>
        <div className="grid grid-cols-2 gap-2">
          <NumberInput value={el.x} onChange={(x) => update({ x })} suffix="X" />
          <NumberInput value={el.y} onChange={(y) => update({ y })} suffix="Y" />
          <NumberInput value={el.w} min={0.5} onChange={(w) => update({ w })} suffix="W" />
          <NumberInput value={el.h} min={0.2} onChange={(h) => update({ h })} suffix="H" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className="h-7 rounded-md border border-line px-2 text-[11px] hover:bg-ink-50" onClick={() => update({ x: Math.round(((page.width - el.w) / 2) * 10) / 10 })}>
            Centre horizontally
          </button>
          <button type="button" className="h-7 rounded-md border border-line px-2 text-[11px] hover:bg-ink-50" onClick={() => update({ y: Math.round(((page.height - el.h) / 2) * 10) / 10 })}>
            Centre vertically
          </button>
        </div>
        {el.type !== "table" && el.type !== "qr" ? (
          <Row label="Rotation">
            <NumberInput value={el.rotation} min={-180} max={180} step={1} onChange={(rotation) => update({ rotation })} suffix="°" />
          </Row>
        ) : null}
        <Row label="Opacity">
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={el.opacity}
            onChange={(e) => update({ opacity: Number(e.target.value) }, key("opacity"))}
            className="w-full accent-ink-800"
          />
        </Row>
        <div className="flex gap-4">
          <Toggle checked={el.locked} onChange={(locked) => update({ locked })} label="Locked" />
          <Toggle checked={el.hidden} onChange={(hidden) => update({ hidden })} label="Hidden" />
        </div>
      </Section>

      {el.type === "text" ? (
        <>
          <Section title="Content">
            <textarea
              className={cn(inputCls, "h-auto min-h-20 py-1.5 font-mono leading-relaxed")}
              value={el.content}
              onChange={(e) => update({ content: e.target.value }, key("content"))}
              rows={4}
            />
            <select
              className={inputCls}
              value=""
              aria-label="Insert a field"
              onChange={(e) => {
                if (e.target.value) update({ content: `${el.content}{{${e.target.value}}}` });
              }}
            >
              <option value="">Insert a field…</option>
              {definition.fields.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
              {SYSTEM_PLACEHOLDERS.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
            <p className="text-[11px] leading-relaxed text-muted">
              Write <code className="font-mono">{"{{field}}"}</code> to insert data. Add <code className="font-mono">|{FORMATTERS.join(", |")}</code> to format, e.g.{" "}
              <code className="font-mono">{"{{studentName|upper}}"}</code>.
            </p>
          </Section>
          <Section title="Type">
            <FontSelect value={el.fontFamily} onChange={(fontFamily) => update({ fontFamily })} assets={assets} onUploaded={onAssetUploaded} />
            <div className="grid grid-cols-2 gap-2">
              <NumberInput value={el.fontSize} min={4} max={200} step={0.5} onChange={(fontSize) => update({ fontSize })} suffix="pt" />
              <NumberInput value={el.lineHeight} min={0.8} max={3} step={0.05} onChange={(lineHeight) => update({ lineHeight })} suffix="lh" />
            </div>
            <Row label="Colour">
              <ColorInput value={el.color} onChange={(c) => c && update({ color: c })} />
            </Row>
            <div className="flex flex-wrap items-center gap-2">
              <Segmented
                value={el.align}
                onChange={(align) => update({ align })}
                options={[
                  { value: "left", label: <AlignLeft className="size-3.5" />, title: "Align left" },
                  { value: "center", label: <AlignCenter className="size-3.5" />, title: "Align centre" },
                  { value: "right", label: <AlignRight className="size-3.5" />, title: "Align right" },
                ]}
              />
              <Segmented
                value={el.verticalAlign}
                onChange={(verticalAlign) => update({ verticalAlign })}
                options={[
                  { value: "top", label: "Top", title: "Align top" },
                  { value: "middle", label: "Mid", title: "Align middle" },
                  { value: "bottom", label: "Bot", title: "Align bottom" },
                ]}
              />
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <Toggle checked={el.bold} onChange={(bold) => update({ bold })} label="Bold" />
              <Toggle checked={el.italic} onChange={(italic) => update({ italic })} label="Italic" />
              <Toggle checked={el.uppercase} onChange={(uppercase) => update({ uppercase })} label="Uppercase" />
              <Toggle checked={el.autoShrink} onChange={(autoShrink) => update({ autoShrink })} label="Shrink to fit" />
            </div>
            {el.fontFamily.startsWith("asset:") ? (
              <p className="text-[11px] text-muted">Uploaded fonts use their own weight; upload the bold face separately if you need it.</p>
            ) : null}
          </Section>
        </>
      ) : null}

      {el.type === "image" ? (
        <Section title="Image">
          <AssetPicker kind="IMAGE" assets={assets} value={el.assetId} onChange={(assetId) => update({ assetId })} onUploaded={onAssetUploaded} />
          <Row label="Fit">
            <select className={inputCls} value={el.fit} onChange={(e) => update({ fit: e.target.value as "contain" })}>
              <option value="contain">Fit inside</option>
              <option value="cover">Fill and crop</option>
              <option value="stretch">Stretch</option>
            </select>
          </Row>
          <p className="text-[11px] text-muted">Use transparent PNGs for logos, seals and signatures. 300 dpi prints sharply.</p>
        </Section>
      ) : null}

      {el.type === "qr" ? (
        <Section title="Verification QR">
          <p className="text-[11px] leading-relaxed text-muted">Encodes each document&apos;s verification link. Keep it at least 18 mm wide so phones scan it reliably.</p>
          <Row label="Colour">
            <ColorInput value={el.foreground} onChange={(c) => c && update({ foreground: c })} />
          </Row>
          <Row label="Background">
            <ColorInput value={el.background} onChange={(background) => update({ background })} allowNone noneLabel="Clear" />
          </Row>
          <Row label="Quiet zone">
            <NumberInput value={el.margin} min={0} max={4} step={1} onChange={(margin) => update({ margin: Math.round(margin) })} suffix="mod" />
          </Row>
          <Row label="Error level">
            <select className={inputCls} value={el.errorCorrection} onChange={(e) => update({ errorCorrection: e.target.value as "M" })}>
              <option value="L">Low (smallest)</option>
              <option value="M">Medium (recommended)</option>
              <option value="Q">Quartile</option>
              <option value="H">High (survives damage)</option>
            </select>
          </Row>
        </Section>
      ) : null}

      {el.type === "rect" || el.type === "ellipse" ? (
        <Section title="Appearance">
          <Row label="Fill">
            <ColorInput value={el.fill} onChange={(fill) => update({ fill })} allowNone />
          </Row>
          <Row label="Border">
            <ColorInput value={el.stroke} onChange={(stroke) => update({ stroke })} allowNone />
          </Row>
          <Row label="Border width">
            <NumberInput value={el.strokeWidth} min={0} max={20} step={0.25} onChange={(strokeWidth) => update({ strokeWidth })} suffix="pt" />
          </Row>
        </Section>
      ) : null}

      {el.type === "line" ? (
        <Section title="Line">
          <Row label="Colour">
            <ColorInput value={el.color} onChange={(c) => c && update({ color: c })} />
          </Row>
          <Row label="Thickness">
            <NumberInput value={el.thickness} min={0.1} max={20} step={0.1} onChange={(thickness) => update({ thickness })} suffix="pt" />
          </Row>
          <Row label="Style">
            <select className={inputCls} value={el.style} onChange={(e) => update({ style: e.target.value as "solid" })}>
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
            </select>
          </Row>
          <p className="text-[11px] text-muted">Wider than tall draws a horizontal line; taller than wide draws a vertical one.</p>
        </Section>
      ) : null}

      {el.type === "table" ? <TablePanel el={el} definition={definition} assets={assets} onAssetUploaded={onAssetUploaded} update={update} /> : null}
    </div>
  );
}

function TablePanel({
  el,
  definition,
  assets,
  onAssetUploaded,
  update,
}: {
  el: Extract<TemplateElement, { type: "table" }>;
  definition: TemplateDefinition;
  assets: AssetInfo[];
  onAssetUploaded: (a: AssetInfo) => void;
  update: Update;
}) {
  const setColumns = (columns: typeof el.columns, coalesce?: string) => update({ columns } as Partial<TemplateElement>, coalesce);
  const options = [{ key: "#", label: "Serial number" }, ...definition.subjectFields.map((s) => ({ key: s.key, label: s.label }))];
  return (
    <>
      <Section
        title="Columns"
        actions={
          <button
            type="button"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-700 hover:underline"
            onClick={() => setColumns([...el.columns, { key: definition.subjectFields[0]?.key ?? "#", header: "New column", width: 1, align: "left" }])}
            disabled={el.columns.length >= 15}
          >
            <Plus className="size-3" /> Column
          </button>
        }
      >
        {definition.subjectFields.length === 0 ? (
          <p className="rounded-md bg-pending-50 px-2 py-1.5 text-[11px] text-pending-700">Add subject fields on the Data tab to fill this table.</p>
        ) : null}
        <ul className="space-y-2">
          {el.columns.map((c, i) => (
            <li key={i} className="space-y-1.5 rounded-md border border-line p-2">
              <div className="flex gap-1.5">
                <input
                  className={inputCls}
                  value={c.header}
                  aria-label="Column heading"
                  onChange={(e) => setColumns(el.columns.map((x, j) => (j === i ? { ...x, header: e.target.value } : x)), `${el.id}:col${i}`)}
                />
                <IconButton label="Remove column" onClick={() => setColumns(el.columns.filter((_, j) => j !== i))} icon={Trash2} />
              </div>
              <div className="grid grid-cols-[1fr_4.5rem] gap-1.5">
                <select
                  className={inputCls}
                  value={c.key}
                  aria-label="Column data"
                  onChange={(e) => setColumns(el.columns.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}
                >
                  {options.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <NumberInput value={c.width} min={0.1} max={100} step={0.1} onChange={(width) => setColumns(el.columns.map((x, j) => (j === i ? { ...x, width } : x)))} suffix="w" />
              </div>
              <Segmented
                value={c.align}
                onChange={(align) => setColumns(el.columns.map((x, j) => (j === i ? { ...x, align } : x)))}
                options={[
                  { value: "left", label: <AlignLeft className="size-3" />, title: "Left" },
                  { value: "center", label: <AlignCenter className="size-3" />, title: "Centre" },
                  { value: "right", label: <AlignRight className="size-3" />, title: "Right" },
                ]}
              />
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Table style">
        <FontSelect value={el.fontFamily} onChange={(fontFamily) => update({ fontFamily })} assets={assets} onUploaded={onAssetUploaded} />
        <div className="grid grid-cols-2 gap-2">
          <NumberInput value={el.fontSize} min={4} max={24} step={0.5} onChange={(fontSize) => update({ fontSize })} suffix="pt" />
          <NumberInput value={el.rowHeight} min={3} max={30} step={0.5} onChange={(rowHeight) => update({ rowHeight })} suffix="row" />
        </div>
        <Row label="Text">
          <ColorInput value={el.color} onChange={(c) => c && update({ color: c })} />
        </Row>
        <Row label="Header fill">
          <ColorInput value={el.headerFill} onChange={(headerFill) => update({ headerFill })} allowNone />
        </Row>
        <Row label="Header text">
          <ColorInput value={el.headerColor} onChange={(c) => c && update({ headerColor: c })} />
        </Row>
        <Row label="Stripe rows">
          <ColorInput value={el.zebraFill} onChange={(zebraFill) => update({ zebraFill })} allowNone />
        </Row>
        <Row label="Borders">
          <ColorInput value={el.borderColor} onChange={(c) => c && update({ borderColor: c })} />
        </Row>
        <Row label="Border width">
          <NumberInput value={el.borderWidth} min={0} max={5} step={0.25} onChange={(borderWidth) => update({ borderWidth })} suffix="pt" />
        </Row>
        <Toggle checked={el.headerBold} onChange={(headerBold) => update({ headerBold })} label="Bold header" />
      </Section>
    </>
  );
}

// ---------------------------------------------------------------------------
// Page + data fields
// ---------------------------------------------------------------------------

export function PagePanel({
  definition,
  onChange,
  assets,
  onAssetUploaded,
}: {
  definition: TemplateDefinition;
  onChange: (def: TemplateDefinition, coalesceKey?: string) => void;
  assets: AssetInfo[];
  onAssetUploaded: (a: AssetInfo) => void;
}) {
  const page = definition.page;
  const setPage = (patch: Partial<TemplateDefinition["page"]>) => onChange({ ...definition, page: { ...page, ...patch } });
  return (
    <div>
      <Section title="Page">
        <Row label="Size">
          <select className={inputCls} value={page.size} onChange={(e) => setPage({ size: e.target.value as PageSize })}>
            {Object.entries(PAGE_SIZES).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Orientation">
          <Segmented
            value={page.orientation}
            onChange={(orientation) => setPage({ orientation })}
            options={[
              { value: "portrait", label: "Portrait", title: "Portrait" },
              { value: "landscape", label: "Landscape", title: "Landscape" },
            ]}
          />
        </Row>
        <Row label="Colour">
          <ColorInput value={page.background} onChange={(c) => c && setPage({ background: c })} />
        </Row>
      </Section>
      <Section title="Background artwork">
        <p className="text-[11px] leading-relaxed text-muted">
          Have a designed certificate already? Upload it as a full-page image (300 dpi) and place data fields on top.
        </p>
        <AssetPicker kind="IMAGE" assets={assets} value={page.backgroundAssetId} onChange={(backgroundAssetId) => setPage({ backgroundAssetId })} onUploaded={onAssetUploaded} />
      </Section>
    </div>
  );
}

const CORE_KEYS = new Set<string>(CORE_FIELDS.map((f) => f.key));

export function FieldsPanel({ definition, onChange }: { definition: TemplateDefinition; onChange: (def: TemplateDefinition, coalesceKey?: string) => void }) {
  const [newKey, setNewKey] = useState("");
  const validKey = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(newKey);
  const keys = new Set([...definition.fields.map((f) => f.key), ...definition.subjectFields.map((f) => `subject.${f.key}`)]);

  const setField = (i: number, patch: Partial<TemplateDefinition["fields"][number]>, k?: string) =>
    onChange({ ...definition, fields: definition.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }, k);
  const setSubject = (i: number, patch: Partial<TemplateDefinition["subjectFields"][number]>, k?: string) =>
    onChange({ ...definition, subjectFields: definition.subjectFields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }, k);

  return (
    <div>
      <Section title="Student fields">
        <p className="text-[11px] leading-relaxed text-muted">One value per document. The key is the CSV column name.</p>
        <ul className="space-y-2">
          {definition.fields.map((f, i) => (
            <li key={f.key} className="space-y-1.5 rounded-md border border-line p-2">
              <div className="flex items-center justify-between gap-2">
                <code className="truncate font-mono text-[11px] text-ink-700">{f.key}</code>
                {CORE_KEYS.has(f.key) ? (
                  <span className="text-[10px] text-faint">Always required</span>
                ) : (
                  <IconButton label="Remove field" onClick={() => onChange({ ...definition, fields: definition.fields.filter((_, j) => j !== i) })} icon={Trash2} />
                )}
              </div>
              <input className={inputCls} value={f.label} aria-label="Label" placeholder="Label" onChange={(e) => setField(i, { label: e.target.value }, `field:${f.key}:label`)} />
              <input className={inputCls} value={f.sample} aria-label="Sample value" placeholder="Sample value for previews" onChange={(e) => setField(i, { sample: e.target.value }, `field:${f.key}:sample`)} />
              {!CORE_KEYS.has(f.key) ? <Toggle checked={f.required} onChange={(required) => setField(i, { required })} label="Required" /> : null}
            </li>
          ))}
        </ul>
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!validKey || keys.has(newKey)) return;
            onChange({ ...definition, fields: [...definition.fields, { key: newKey, label: newKey, required: false, sample: "" }] });
            setNewKey("");
          }}
        >
          <input className={cn(inputCls, "font-mono")} value={newKey} onChange={(e) => setNewKey(e.target.value.replace(/\s+/g, ""))} placeholder="newFieldKey" aria-label="New field key" />
          <button type="submit" disabled={!validKey || keys.has(newKey)} className="h-8 shrink-0 rounded-md bg-ink-800 px-2.5 text-xs font-medium text-white disabled:bg-ink-300">
            Add
          </button>
        </form>
      </Section>
      <Section
        title="Subject fields (marks table)"
        actions={
          <button
            type="button"
            className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-700 hover:underline"
            disabled={definition.subjectFields.length >= 15}
            onClick={() => {
              let n = definition.subjectFields.length + 1;
              while (definition.subjectFields.some((s) => s.key === `column${n}`)) n++;
              onChange({ ...definition, subjectFields: [...definition.subjectFields, { key: `column${n}`, label: `Column ${n}`, sample: "" }] });
            }}
          >
            <Plus className="size-3" /> Field
          </button>
        }
      >
        <p className="text-[11px] leading-relaxed text-muted">
          One row per subject. In the CSV, prefix these columns with <code className="font-mono">subject.</code> and repeat the student&apos;s row once per subject.
        </p>
        <ul className="space-y-2">
          {definition.subjectFields.map((s, i) => (
            <li key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-1.5">
              <input
                className={cn(inputCls, "font-mono")}
                value={s.key}
                aria-label="Key"
                onChange={(e) => {
                  const v = e.target.value.replace(/[^a-zA-Z0-9_]/g, "");
                  if (v) setSubject(i, { key: v }, `subject:${i}:key`);
                }}
              />
              <input className={inputCls} value={s.label} aria-label="Label" onChange={(e) => setSubject(i, { label: e.target.value }, `subject:${i}:label`)} />
              <IconButton label="Remove" onClick={() => onChange({ ...definition, subjectFields: definition.subjectFields.filter((_, j) => j !== i) })} icon={Trash2} />
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
