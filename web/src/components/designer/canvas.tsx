"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { ImageIcon } from "lucide-react";
import { resolvePlaceholders, type PlaceholderContext } from "@/lib/template/placeholders";
import {
  pageDimensions,
  type FontFamily,
  type QrElement,
  type TableElement,
  type TemplateDefinition,
  type TemplateElement,
  type TextElement,
} from "@/lib/template/schema";
import { cn } from "@/lib/utils";

/** Points → millimetres. */
export const PT_TO_MM = 25.4 / 72;

export function cssFontFamily(family: FontFamily): string {
  if (family.startsWith("asset:")) return `"asset-${family.slice(6)}", Helvetica, Arial, sans-serif`;
  if (family === "Times") return `"Times New Roman", Times, serif`;
  if (family === "Courier") return `"Courier New", Courier, monospace`;
  return `Helvetica, Arial, sans-serif`;
}

/** Register uploaded fonts with the browser so the preview uses them. */
export function useAssetFonts(definition: TemplateDefinition) {
  const ids = useMemo(() => {
    const set = new Set<string>();
    for (const el of definition.elements) {
      if ((el.type === "text" || el.type === "table") && el.fontFamily.startsWith("asset:")) set.add(el.fontFamily.slice(6));
    }
    return [...set];
  }, [definition.elements]);

  useEffect(() => {
    for (const id of ids) {
      const family = `asset-${id}`;
      if ([...document.fonts].some((f) => f.family.replace(/"/g, "") === family)) continue;
      const face = new FontFace(family, `url(/api/assets/${id})`);
      face
        .load()
        .then((loaded) => document.fonts.add(loaded))
        .catch(() => undefined);
    }
  }, [ids]);
}

const qrCache = new Map<string, string>();

function useQrSvg(el: QrElement, text: string): string {
  const key = `${text}|${el.foreground}|${el.background}|${el.margin}|${el.errorCorrection}`;
  const [state, setState] = useState<{ key: string; svg: string }>({ key: "", svg: "" });
  const cached = qrCache.get(key);
  useEffect(() => {
    if (qrCache.has(key)) return;
    let alive = true;
    QRCode.toString(text, {
      type: "svg",
      margin: el.margin,
      errorCorrectionLevel: el.errorCorrection,
      color: { dark: el.foreground, light: el.background ?? "#0000" },
    })
      .then((out) => {
        qrCache.set(key, out);
        if (alive) setState({ key, svg: out });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key, text, el.margin, el.errorCorrection, el.foreground, el.background]);
  return cached ?? (state.key === key ? state.svg : "");
}

function TextView({ el, scale, ctx, raw }: { el: TextElement; scale: number; ctx: PlaceholderContext; raw: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  let text = raw ? el.content : resolvePlaceholders(el.content, ctx);
  if (el.uppercase) text = text.toUpperCase();
  const baseSize = el.fontSize * PT_TO_MM * scale;
  const [size, setSize] = useState(baseSize);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !el.autoShrink) {
      setSize(baseSize);
      return;
    }
    let s = baseSize;
    node.style.fontSize = `${s}px`;
    let guard = 0;
    while (node.scrollWidth > node.clientWidth + 0.5 && s > 4 * PT_TO_MM * scale && guard++ < 80) {
      s -= 0.25 * PT_TO_MM * scale;
      node.style.fontSize = `${s}px`;
    }
    setSize(s);
  }, [text, baseSize, el.autoShrink, el.fontFamily, el.bold, el.italic, scale, el.w]);

  return (
    <div
      ref={ref}
      className="flex h-full w-full overflow-hidden"
      style={{
        fontFamily: cssFontFamily(el.fontFamily),
        fontSize: `${size}px`,
        fontWeight: el.bold ? 700 : 400,
        fontStyle: el.italic ? "italic" : "normal",
        color: el.color,
        lineHeight: el.lineHeight,
        textAlign: el.align,
        justifyContent: el.align === "center" ? "center" : el.align === "right" ? "flex-end" : "flex-start",
        alignItems: el.verticalAlign === "middle" ? "center" : el.verticalAlign === "bottom" ? "flex-end" : "flex-start",
        whiteSpace: el.autoShrink ? "nowrap" : "pre-wrap",
        wordBreak: "break-word",
      }}
    >
      <span className="block w-full">{text || (raw ? "" : " ")}</span>
    </div>
  );
}

function TableView({ el, scale, subjects }: { el: TableElement; scale: number; subjects: Record<string, string>[] }) {
  const total = el.columns.reduce((s, c) => s + c.width, 0);
  let rowH = el.rowHeight;
  if ((subjects.length + 1) * rowH > el.h) rowH = Math.max(3, el.h / (subjects.length + 1));
  const visible = subjects.slice(0, Math.max(0, Math.floor(el.h / rowH) - 1));
  const fontSize = Math.min(el.fontSize * PT_TO_MM, rowH * 0.62 * PT_TO_MM * (72 / 25.4)) * scale;
  const border = el.borderWidth > 0 ? `${el.borderWidth * PT_TO_MM * scale}px solid ${el.borderColor}` : "none";
  const cell = (align: string): React.CSSProperties => ({
    border,
    height: rowH * scale,
    padding: `0 ${1.2 * scale}px`,
    textAlign: align as "left",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  });
  return (
    <table
      style={{ width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontFamily: cssFontFamily(el.fontFamily), fontSize, color: el.color }}
    >
      <colgroup>
        {el.columns.map((c, i) => (
          <col key={i} style={{ width: `${(c.width / total) * 100}%` }} />
        ))}
      </colgroup>
      <thead>
        <tr style={{ background: el.headerFill ?? "transparent", color: el.headerColor, fontWeight: el.headerBold ? 700 : 400 }}>
          {el.columns.map((c, i) => (
            <th key={i} style={cell(c.align)}>
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {visible.map((row, r) => (
          <tr key={r} style={{ background: el.zebraFill && r % 2 === 1 ? el.zebraFill : "transparent" }}>
            {el.columns.map((c, i) => (
              <td key={i} style={cell(c.align)}>
                {c.key === "#" ? r + 1 : (row[c.key] ?? "")}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function QrView({ el, text }: { el: QrElement; text: string }) {
  const svg = useQrSvg(el, text);
  return (
    <div
      className="flex h-full w-full items-center justify-center [&_svg]:h-full [&_svg]:w-auto [&_svg]:max-w-full"
      // SVG markup is produced locally by the qrcode library.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export const ElementView = memo(function ElementView({
  el,
  scale,
  ctx,
  subjects,
  qrText,
  raw,
}: {
  el: TemplateElement;
  scale: number;
  ctx: PlaceholderContext;
  subjects: Record<string, string>[];
  qrText: string;
  raw: boolean;
}) {
  switch (el.type) {
    case "text":
      return <TextView el={el} scale={scale} ctx={ctx} raw={raw} />;
    case "image":
      return el.assetId ? (
        // eslint-disable-next-line @next/next/no-img-element -- private asset served by our API
        <img
          src={`/api/assets/${el.assetId}`}
          alt=""
          draggable={false}
          className="h-full w-full select-none"
          style={{ objectFit: el.fit === "stretch" ? "fill" : el.fit }}
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 border border-dashed border-ink-300 bg-ink-50/50 text-[10px] text-ink-600">
          <ImageIcon className="size-3.5" aria-hidden />
          <span className="truncate px-1">{el.name ?? "Image"}</span>
        </div>
      );
    case "qr":
      return <QrView el={el} text={qrText} />;
    case "rect":
      return (
        <div
          className="h-full w-full"
          style={{
            background: el.fill ?? "transparent",
            border: el.stroke && el.strokeWidth > 0 ? `${el.strokeWidth * PT_TO_MM * scale}px solid ${el.stroke}` : "none",
          }}
        />
      );
    case "ellipse":
      return (
        <div
          className="h-full w-full rounded-[50%]"
          style={{
            background: el.fill ?? "transparent",
            border: el.stroke && el.strokeWidth > 0 ? `${el.strokeWidth * PT_TO_MM * scale}px solid ${el.stroke}` : "none",
          }}
        />
      );
    case "line": {
      const horizontal = el.w >= el.h;
      const t = Math.max(1, el.thickness * PT_TO_MM * scale);
      const style = el.style === "solid" ? "solid" : el.style;
      return (
        <div className="flex h-full w-full items-center justify-center">
          <div
            style={
              horizontal
                ? { width: "100%", borderTop: `${t}px ${style} ${el.color}` }
                : { height: "100%", borderLeft: `${t}px ${style} ${el.color}` }
            }
          />
        </div>
      );
    }
    case "table":
      return <TableView el={el} scale={scale} subjects={subjects} />;
  }
});

export type CanvasProps = {
  definition: TemplateDefinition;
  /** Pixels per millimetre. */
  scale: number;
  ctx: PlaceholderContext;
  subjects: Record<string, string>[];
  qrText: string;
  raw?: boolean;
  className?: string;
  /** Interactive hooks (designer only). */
  selectedId?: string | null;
  onElementPointerDown?: (e: React.PointerEvent, id: string, mode: DragMode) => void;
  onBackgroundPointerDown?: () => void;
  showGrid?: boolean;
};

export type DragMode = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const HANDLES: { mode: DragMode; className: string; cursor: string }[] = [
  { mode: "nw", className: "-left-1 -top-1", cursor: "nwse-resize" },
  { mode: "n", className: "left-1/2 -top-1 -translate-x-1/2", cursor: "ns-resize" },
  { mode: "ne", className: "-right-1 -top-1", cursor: "nesw-resize" },
  { mode: "e", className: "-right-1 top-1/2 -translate-y-1/2", cursor: "ew-resize" },
  { mode: "se", className: "-right-1 -bottom-1", cursor: "nwse-resize" },
  { mode: "s", className: "left-1/2 -bottom-1 -translate-x-1/2", cursor: "ns-resize" },
  { mode: "sw", className: "-left-1 -bottom-1", cursor: "nesw-resize" },
  { mode: "w", className: "-left-1 top-1/2 -translate-y-1/2", cursor: "ew-resize" },
];

export function TemplateCanvas({
  definition,
  scale,
  ctx,
  subjects,
  qrText,
  raw = false,
  className,
  selectedId,
  onElementPointerDown,
  onBackgroundPointerDown,
  showGrid,
}: CanvasProps) {
  useAssetFonts(definition);
  const { width, height } = pageDimensions(definition.page);
  const interactive = Boolean(onElementPointerDown);

  return (
    <div
      className={cn("relative overflow-hidden bg-white shadow-[0_1px_3px_rgb(10_22_48/0.12),0_8px_24px_rgb(10_22_48/0.08)]", className)}
      style={{ width: width * scale, height: height * scale, background: definition.page.background }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onBackgroundPointerDown?.();
      }}
    >
      {definition.page.backgroundAssetId ? (
        // eslint-disable-next-line @next/next/no-img-element -- private asset served by our API
        <img
          src={`/api/assets/${definition.page.backgroundAssetId}`}
          alt=""
          draggable={false}
          className="pointer-events-none absolute inset-0 h-full w-full select-none"
          style={{ objectFit: "fill" }}
        />
      ) : null}
      {showGrid ? (
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage: `linear-gradient(to right, rgb(52 90 147 / 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgb(52 90 147 / 0.08) 1px, transparent 1px)`,
            backgroundSize: `${10 * scale}px ${10 * scale}px`,
          }}
        />
      ) : null}
      {definition.elements.map((el) => {
        if (el.hidden) return null;
        const selected = el.id === selectedId;
        return (
          <div
            key={el.id}
            className={cn(
              "absolute",
              interactive && !el.locked && "cursor-move",
              interactive && "hover:outline hover:outline-1 hover:outline-ink-300",
              selected && "outline outline-1 outline-ink-600 hover:outline-ink-600",
            )}
            style={{
              left: el.x * scale,
              top: el.y * scale,
              width: el.w * scale,
              height: el.h * scale,
              opacity: el.opacity,
              transform: el.rotation && el.type !== "table" && el.type !== "qr" ? `rotate(${el.rotation}deg)` : undefined,
            }}
            onPointerDown={interactive ? (e) => onElementPointerDown?.(e, el.id, "move") : undefined}
          >
            <ElementView el={el} scale={scale} ctx={ctx} subjects={subjects} qrText={qrText} raw={raw} />
            {selected && interactive && !el.locked
              ? HANDLES.map((h) => (
                  <span
                    key={h.mode}
                    className={cn("absolute z-10 size-2 rounded-[2px] border border-ink-600 bg-white", h.className)}
                    style={{ cursor: h.cursor }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onElementPointerDown?.(e, el.id, h.mode);
                    }}
                  />
                ))
              : null}
          </div>
        );
      })}
    </div>
  );
}

/** Small non-interactive preview used on the template list. */
export function TemplateThumbnail({ definition, width, institution }: { definition: TemplateDefinition; width: number; institution: { name: string; address: string } }) {
  const dims = pageDimensions(definition.page);
  const scale = width / dims.width;
  const ctx: PlaceholderContext = {
    fields: Object.fromEntries(definition.fields.map((f) => [f.key, f.sample || f.label])),
    system: sampleSystemValues(institution),
  };
  const subjects = sampleSubjects(definition);
  return (
    <div className="pointer-events-none select-none" aria-hidden>
      <TemplateCanvas definition={definition} scale={scale} ctx={ctx} subjects={subjects} qrText="https://verify.example/v/SAMPLE" />
    </div>
  );
}

export function sampleSystemValues(institution: { name: string; address: string }, prefix = "GEU"): Record<string, string> {
  return {
    "institution.name": institution.name,
    "institution.address": institution.address,
    "document.id": `${prefix}-DEG-7K3M-9Q2X-H4PZ-R7TA`,
    "document.issueDate": new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric" }).format(new Date()),
    "document.issueDateISO": new Date().toISOString().slice(0, 10),
    "document.verifyUrl": "https://verify.example.edu/v/SAMPLE",
    "document.kind": "Degree",
  };
}

export function sampleSubjects(definition: TemplateDefinition): Record<string, string>[] {
  if (definition.subjectFields.length === 0) return [];
  const names = ["Design and Analysis of Algorithms", "Operating Systems", "Computer Networks", "Database Management Systems", "Software Engineering", "Theory of Computation"];
  const grades = ["A+", "A", "B+", "A", "O", "B"];
  return names.map((name, i) =>
    Object.fromEntries(
      definition.subjectFields.map((s) => {
        if (s.key === "name") return [s.key, name];
        if (s.key === "code") return [s.key, `CS30${i + 1}`];
        if (s.key === "grade") return [s.key, grades[i]!];
        if (s.key === "marksObtained") return [s.key, String(72 + i * 4)];
        return [s.key, s.sample || "—"];
      }),
    ),
  );
}
