import "server-only";
import fontkit from "@pdf-lib/fontkit";
import {
  clip,
  degrees,
  endPath,
  LineCapStyle,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  StandardFonts,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "pdf-lib";
import QRCode from "qrcode";
import { resolvePlaceholders, type PlaceholderContext } from "@/lib/template/placeholders";
import {
  pageDimensions,
  type EllipseElement,
  type FontFamily,
  type ImageElement,
  type LineElement,
  type QrElement,
  type RectElement,
  type TableElement,
  type TemplateDefinition,
  type TextElement,
} from "@/lib/template/schema";

export const MM = 72 / 25.4;

export type RenderAsset = { kind: "IMAGE" | "FONT"; mimeType: string; data: Uint8Array };
export type RenderAssets = Map<string, RenderAsset>;

export type RenderInput = {
  definition: TemplateDefinition;
  fields: Record<string, string>;
  subjects: Record<string, string>[];
  system: Record<string, string>;
  /** Text encoded in every QR element (the verification URL). */
  qrText: string;
  assets: RenderAssets;
  /** Diagonal warning text for previews, e.g. "SPECIMEN — NOT VALID". */
  watermark?: string;
  info: { title: string; subject: string; author: string; keywords: string[]; createdAt: Date };
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function hexToRgb(hex: string): RGB {
  const n = Number.parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

const WINANSI_EXTRA = new Set([..."€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ"]);
const REPLACEMENTS: Record<string, string> = {
  "‐": "-",
  "‑": "-",
  "‒": "-",
  "−": "-",
  " ": " ",
  " ": " ",
  "​": "",
  "₹": "Rs.",
  "′": "'",
  "″": '"',
};

/** Standard PDF fonts only cover Windows-1252. Map what we can and replace the rest. */
export function toWinAnsi(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) {
    const c = ch.codePointAt(0)!;
    if (c === 10 || (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WINANSI_EXTRA.has(ch)) {
      out += ch;
    } else if (ch in REPLACEMENTS) {
      out += REPLACEMENTS[ch];
    } else {
      const stripped = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
      out += stripped && [...stripped].every((s) => s.codePointAt(0)! < 0x7f) ? stripped : "?";
    }
  }
  return out;
}

function rotateAround(px: number, py: number, cx: number, cy: number, deg: number): [number, number] {
  if (!deg) return [px, py];
  const r = (deg * Math.PI) / 180;
  const dx = px - cx;
  const dy = py - cy;
  return [cx + dx * Math.cos(r) - dy * Math.sin(r), cy + dx * Math.sin(r) + dy * Math.cos(r)];
}

export function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (font.widthOfTextAtSize(word, size) <= maxWidth) {
        line = word;
        continue;
      }
      let chunk = "";
      for (const ch of word) {
        if (chunk && font.widthOfTextAtSize(chunk + ch, size) > maxWidth) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk += ch;
        }
      }
      line = chunk;
    }
    lines.push(line);
  }
  return lines;
}

function truncateToWidth(text: string, font: PDFFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 0 && font.widthOfTextAtSize(`${cut}…`, size) > maxWidth) cut = cut.slice(0, -1);
  return cut ? `${cut}…` : "";
}

const STANDARD: Record<"Helvetica" | "Times" | "Courier", [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  Helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  Times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  Courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};

type ResolvedFont = { font: PDFFont; standard: boolean };

class FontCache {
  private cache = new Map<string, Promise<ResolvedFont>>();
  constructor(
    private readonly pdf: PDFDocument,
    private readonly assets: RenderAssets,
  ) {}

  get(family: FontFamily, bold: boolean, italic: boolean): Promise<ResolvedFont> {
    const key = `${family}|${bold}|${italic}`;
    let entry = this.cache.get(key);
    if (!entry) {
      entry = this.load(family, bold, italic);
      this.cache.set(key, entry);
    }
    return entry;
  }

  private async load(family: FontFamily, bold: boolean, italic: boolean): Promise<ResolvedFont> {
    if (family.startsWith("asset:")) {
      const asset = this.assets.get(family.slice("asset:".length));
      if (asset?.kind === "FONT") {
        return { font: await this.pdf.embedFont(asset.data, { subset: true }), standard: false };
      }
      family = "Helvetica";
    }
    const variants = STANDARD[family as keyof typeof STANDARD] ?? STANDARD.Helvetica;
    const index = (bold ? 1 : 0) + (italic ? 2 : 0);
    return { font: await this.pdf.embedFont(variants[index]!), standard: true };
  }
}

class ImageCache {
  private cache = new Map<string, Promise<PDFImage | null>>();
  constructor(
    private readonly pdf: PDFDocument,
    private readonly assets: RenderAssets,
  ) {}

  get(id: string): Promise<PDFImage | null> {
    let entry = this.cache.get(id);
    if (!entry) {
      const asset = this.assets.get(id);
      entry =
        asset?.kind !== "IMAGE"
          ? Promise.resolve(null)
          : asset.mimeType === "image/png"
            ? this.pdf.embedPng(asset.data)
            : this.pdf.embedJpg(asset.data);
      this.cache.set(id, entry);
    }
    return entry;
  }
}

type DrawCtx = {
  page: PDFPage;
  pageHeight: number;
  fonts: FontCache;
  images: ImageCache;
  placeholders: PlaceholderContext;
  subjects: Record<string, string>[];
  qrText: string;
};

function box(el: { x: number; y: number; w: number; h: number }, pageHeight: number) {
  const x = el.x * MM;
  const top = el.y * MM;
  const w = el.w * MM;
  const h = el.h * MM;
  return { x, top, w, h, bottom: pageHeight - top - h, cx: x + w / 2, cy: pageHeight - top - h / 2 };
}

// ---------------------------------------------------------------------------
// Element painters
// ---------------------------------------------------------------------------

async function drawTextElement(ctx: DrawCtx, el: TextElement) {
  let text = resolvePlaceholders(el.content, ctx.placeholders);
  if (el.uppercase) text = text.toUpperCase();
  const { font, standard } = await ctx.fonts.get(el.fontFamily, el.bold, el.italic);
  if (standard) text = toWinAnsi(text);
  if (!text.trim()) return;

  const b = box(el, ctx.pageHeight);
  let size = el.fontSize;
  let lines: string[];
  if (el.autoShrink) {
    const single = text.replace(/\s*\n\s*/g, " ");
    while (size > 4 && font.widthOfTextAtSize(single, size) > b.w) size -= 0.25;
    lines = [single];
  } else {
    lines = wrapText(text, font, size, b.w);
  }

  const lineHeight = size * el.lineHeight;
  const blockHeight = lines.length * lineHeight;
  const offset = el.verticalAlign === "middle" ? (b.h - blockHeight) / 2 : el.verticalAlign === "bottom" ? b.h - blockHeight : 0;
  const full = font.heightAtSize(size);
  const ascent = font.heightAtSize(size, { descender: false });
  const theta = -el.rotation;
  const color = hexToRgb(el.color);

  lines.forEach((line, i) => {
    if (!line) return;
    const width = font.widthOfTextAtSize(line, size);
    const lx = el.align === "center" ? b.x + (b.w - width) / 2 : el.align === "right" ? b.x + b.w - width : b.x;
    const baselineFromTop = b.top + offset + i * lineHeight + (lineHeight - full) / 2 + ascent;
    const [px, py] = rotateAround(lx, ctx.pageHeight - baselineFromTop, b.cx, b.cy, theta);
    ctx.page.drawText(line, { x: px, y: py, size, font, color, opacity: el.opacity, rotate: degrees(theta) });
  });
}

async function drawImageElement(ctx: DrawCtx, el: ImageElement) {
  if (!el.assetId) return;
  const image = await ctx.images.get(el.assetId);
  if (!image) return;
  const b = box(el, ctx.pageHeight);
  let w = b.w;
  let h = b.h;
  if (el.fit !== "stretch") {
    const scale = el.fit === "contain" ? Math.min(b.w / image.width, b.h / image.height) : Math.max(b.w / image.width, b.h / image.height);
    w = image.width * scale;
    h = image.height * scale;
  }
  const left = b.x + (b.w - w) / 2;
  const bottom = b.bottom + (b.h - h) / 2;
  const theta = -el.rotation;
  const [px, py] = rotateAround(left, bottom, b.cx, b.cy, theta);
  const clipToBox = el.fit === "cover" && !theta;
  if (clipToBox) ctx.page.pushOperators(pushGraphicsState(), rectangle(b.x, b.bottom, b.w, b.h), clip(), endPath());
  ctx.page.drawImage(image, { x: px, y: py, width: w, height: h, opacity: el.opacity, rotate: degrees(theta) });
  if (clipToBox) ctx.page.pushOperators(popGraphicsState());
}

function drawRectElement(ctx: DrawCtx, el: RectElement) {
  if (!el.fill && (!el.stroke || el.strokeWidth === 0)) return;
  const b = box(el, ctx.pageHeight);
  const theta = -el.rotation;
  const [px, py] = rotateAround(b.x, b.bottom, b.cx, b.cy, theta);
  ctx.page.drawRectangle({
    x: px,
    y: py,
    width: b.w,
    height: b.h,
    color: el.fill ? hexToRgb(el.fill) : undefined,
    borderColor: el.stroke && el.strokeWidth > 0 ? hexToRgb(el.stroke) : undefined,
    borderWidth: el.stroke ? el.strokeWidth : 0,
    opacity: el.opacity,
    borderOpacity: el.opacity,
    rotate: degrees(theta),
  });
}

function drawEllipseElement(ctx: DrawCtx, el: EllipseElement) {
  if (!el.fill && (!el.stroke || el.strokeWidth === 0)) return;
  const b = box(el, ctx.pageHeight);
  ctx.page.drawEllipse({
    x: b.cx,
    y: b.cy,
    xScale: b.w / 2,
    yScale: b.h / 2,
    color: el.fill ? hexToRgb(el.fill) : undefined,
    borderColor: el.stroke && el.strokeWidth > 0 ? hexToRgb(el.stroke) : undefined,
    borderWidth: el.stroke ? el.strokeWidth : 0,
    opacity: el.opacity,
    borderOpacity: el.opacity,
    rotate: degrees(-el.rotation),
  });
}

function drawLineElement(ctx: DrawCtx, el: LineElement) {
  const b = box(el, ctx.pageHeight);
  const horizontal = b.w >= b.h;
  let start: [number, number] = horizontal ? [b.x, b.cy] : [b.cx, b.bottom + b.h];
  let end: [number, number] = horizontal ? [b.x + b.w, b.cy] : [b.cx, b.bottom];
  const theta = -el.rotation;
  start = rotateAround(start[0], start[1], b.cx, b.cy, theta);
  end = rotateAround(end[0], end[1], b.cx, b.cy, theta);
  ctx.page.drawLine({
    start: { x: start[0], y: start[1] },
    end: { x: end[0], y: end[1] },
    thickness: el.thickness,
    color: hexToRgb(el.color),
    opacity: el.opacity,
    dashArray: el.style === "dashed" ? [el.thickness * 4, el.thickness * 2.5] : el.style === "dotted" ? [0.01, el.thickness * 2] : undefined,
    lineCap: el.style === "dotted" ? LineCapStyle.Round : LineCapStyle.Butt,
  });
}

/** Vector QR code: one filled path, crisp at any print size. */
function drawQrElement(ctx: DrawCtx, el: QrElement) {
  const qr = QRCode.create(ctx.qrText, { errorCorrectionLevel: el.errorCorrection });
  const n = qr.modules.size;
  const data = qr.modules.data;
  const b = box(el, ctx.pageHeight);
  const side = Math.min(b.w, b.h);
  const unit = side / (n + 2 * el.margin);
  const left = b.x + (b.w - side) / 2;
  const topFromTop = b.top + (b.h - side) / 2;

  if (el.background) {
    ctx.page.drawRectangle({
      x: left,
      y: ctx.pageHeight - topFromTop - side,
      width: side,
      height: side,
      color: hexToRgb(el.background),
      opacity: el.opacity,
    });
  }
  let path = "";
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!data[r * n + c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && data[r * n + c]) c++;
      path += `M${start + el.margin} ${r + el.margin}h${c - start}v1h-${c - start}z`;
    }
  }
  ctx.page.drawSvgPath(path, {
    x: left,
    y: ctx.pageHeight - topFromTop,
    scale: unit,
    color: hexToRgb(el.foreground),
    opacity: el.opacity,
  });
}

async function drawTableElement(ctx: DrawCtx, el: TableElement) {
  const b = box(el, ctx.pageHeight);
  const regular = await ctx.fonts.get(el.fontFamily, false, false);
  const header = await ctx.fonts.get(el.fontFamily, el.headerBold, false);
  const totalWeight = el.columns.reduce((sum, c) => sum + c.width, 0);
  const widths = el.columns.map((c) => (c.width / totalWeight) * b.w);
  const rows = ctx.subjects;

  let rowH = el.rowHeight * MM;
  if ((rows.length + 1) * rowH > b.h) rowH = Math.max(3 * MM, b.h / (rows.length + 1));
  const maxBodyRows = Math.max(0, Math.floor(b.h / rowH) - 1);
  const visible = rows.slice(0, maxBodyRows);
  const size = Math.min(el.fontSize, rowH * 0.62);
  const pad = 1.2 * MM;
  const tableH = (visible.length + 1) * rowH;

  const rowTop = (i: number) => b.top + i * rowH;
  const fillRow = (i: number, color: string) =>
    ctx.page.drawRectangle({ x: b.x, y: ctx.pageHeight - rowTop(i) - rowH, width: b.w, height: rowH, color: hexToRgb(color), opacity: el.opacity });

  if (el.headerFill) fillRow(0, el.headerFill);
  if (el.zebraFill) visible.forEach((_, i) => i % 2 === 1 && fillRow(i + 1, el.zebraFill!));

  const drawCell = (text: string, font: ResolvedFont, color: string, rowIndex: number, colIndex: number) => {
    const value = font.standard ? toWinAnsi(text) : text;
    const col = el.columns[colIndex]!;
    const cellX = b.x + widths.slice(0, colIndex).reduce((s, w) => s + w, 0);
    const cellW = widths[colIndex]!;
    const fitted = truncateToWidth(value, font.font, size, cellW - 2 * pad);
    if (!fitted) return;
    const tw = font.font.widthOfTextAtSize(fitted, size);
    const x = col.align === "center" ? cellX + (cellW - tw) / 2 : col.align === "right" ? cellX + cellW - pad - tw : cellX + pad;
    const full = font.font.heightAtSize(size);
    const ascent = font.font.heightAtSize(size, { descender: false });
    const baseline = rowTop(rowIndex) + (rowH - full) / 2 + ascent;
    ctx.page.drawText(fitted, { x, y: ctx.pageHeight - baseline, size, font: font.font, color: hexToRgb(color), opacity: el.opacity });
  };

  el.columns.forEach((col, c) => drawCell(col.header, header, el.headerColor, 0, c));
  visible.forEach((row, r) =>
    el.columns.forEach((col, c) => drawCell(col.key === "#" ? String(r + 1) : (row[col.key] ?? ""), regular, el.color, r + 1, c)),
  );

  if (el.borderWidth > 0) {
    const color = hexToRgb(el.borderColor);
    const top = ctx.pageHeight - b.top;
    ctx.page.drawRectangle({ x: b.x, y: top - tableH, width: b.w, height: tableH, borderColor: color, borderWidth: el.borderWidth, color: undefined, opacity: el.opacity, borderOpacity: el.opacity });
    for (let i = 1; i <= visible.length; i++) {
      const y = top - i * rowH;
      ctx.page.drawLine({ start: { x: b.x, y }, end: { x: b.x + b.w, y }, thickness: el.borderWidth, color, opacity: el.opacity });
    }
    let x = b.x;
    for (let c = 0; c < widths.length - 1; c++) {
      x += widths[c]!;
      ctx.page.drawLine({ start: { x, y: top }, end: { x, y: top - tableH }, thickness: el.borderWidth, color, opacity: el.opacity });
    }
  }
}

async function drawWatermark(pdf: PDFDocument, page: PDFPage, text: string) {
  const font = await pdf.embedFont(StandardFonts.HelveticaBold);
  const { width, height } = page.getSize();
  const size = Math.min(width, height) / 9;
  const tw = font.widthOfTextAtSize(text, size);
  const angle = Math.atan2(height, width) * (180 / Math.PI);
  const [x, y] = rotateAround(width / 2 - tw / 2, height / 2 - size * 0.35, width / 2, height / 2, angle);
  page.drawText(text, { x, y, size, font, color: rgb(0.7, 0.12, 0.1), opacity: 0.22, rotate: degrees(angle) });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function renderTemplatePdf(input: RenderInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const { width, height } = pageDimensions(input.definition.page);
  const page = pdf.addPage([width * MM, height * MM]);
  const pageHeight = height * MM;

  if (input.definition.page.background.toUpperCase() !== "#FFFFFF") {
    page.drawRectangle({ x: 0, y: 0, width: width * MM, height: pageHeight, color: hexToRgb(input.definition.page.background) });
  }

  const images = new ImageCache(pdf, input.assets);
  const ctx: DrawCtx = {
    page,
    pageHeight,
    fonts: new FontCache(pdf, input.assets),
    images,
    placeholders: { fields: input.fields, system: input.system },
    subjects: input.subjects,
    qrText: input.qrText,
  };

  if (input.definition.page.backgroundAssetId) {
    const bg = await images.get(input.definition.page.backgroundAssetId);
    if (bg) page.drawImage(bg, { x: 0, y: 0, width: width * MM, height: pageHeight });
  }

  for (const el of input.definition.elements) {
    if (el.hidden) continue;
    switch (el.type) {
      case "text":
        await drawTextElement(ctx, el);
        break;
      case "image":
        await drawImageElement(ctx, el);
        break;
      case "rect":
        drawRectElement(ctx, el);
        break;
      case "ellipse":
        drawEllipseElement(ctx, el);
        break;
      case "line":
        drawLineElement(ctx, el);
        break;
      case "qr":
        drawQrElement(ctx, el);
        break;
      case "table":
        await drawTableElement(ctx, el);
        break;
    }
  }

  if (input.watermark) await drawWatermark(pdf, page, input.watermark);

  pdf.setTitle(input.info.title, { showInWindowTitleBar: true });
  pdf.setAuthor(input.info.author);
  pdf.setSubject(input.info.subject);
  pdf.setKeywords(input.info.keywords);
  pdf.setCreator("SafeDocs");
  pdf.setProducer("SafeDocs (Hyperledger Fabric registry)");
  pdf.setCreationDate(input.info.createdAt);
  pdf.setModificationDate(input.info.createdAt);
  return pdf.save({ useObjectStreams: true });
}

export async function mergePdfs(files: Uint8Array[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const file of files) {
    const src = await PDFDocument.load(file, { ignoreEncryption: true });
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  out.setProducer("SafeDocs");
  return out.save({ useObjectStreams: true });
}
