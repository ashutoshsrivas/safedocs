import { z } from "zod";
import { DOCUMENT_KINDS } from "@/lib/constants";

/**
 * Template definition format (schemaVersion 1).
 *
 * All positions and sizes are in millimetres from the top-left corner of the page.
 * Font sizes and stroke widths are in points. Elements are drawn in array order (first = bottom).
 * The same definition drives the browser designer preview and the server-side PDF renderer.
 */

export const PAGE_SIZES = {
  A4: { width: 210, height: 297, label: "A4 (210 × 297 mm)" },
  A3: { width: 297, height: 420, label: "A3 (297 × 420 mm)" },
  LETTER: { width: 215.9, height: 279.4, label: "US Letter" },
  LEGAL: { width: 215.9, height: 355.6, label: "US Legal" },
} as const;
export type PageSize = keyof typeof PAGE_SIZES;

export const STANDARD_FONTS = ["Helvetica", "Times", "Courier"] as const;
export type StandardFont = (typeof STANDARD_FONTS)[number];

export const STANDARD_FONT_LABELS: Record<StandardFont, string> = {
  Helvetica: "Helvetica (sans serif)",
  Times: "Times (serif)",
  Courier: "Courier (monospace)",
};

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex colour like #14284B");
const optionalColor = hexColor.nullable();
const uuid = z.uuid();

/** A standard font name or "asset:<uuid>" for an uploaded TTF/OTF font. */
export const fontFamilySchema = z.union([
  z.enum(STANDARD_FONTS),
  z.string().regex(/^asset:[0-9a-f-]{36}$/, "Unknown font"),
]);
export type FontFamily = z.infer<typeof fontFamilySchema>;

export const fieldKeySchema = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/, "Use letters, numbers and underscores, starting with a letter");

const baseElement = {
  id: z.string().min(1).max(40),
  name: z.string().max(60).optional(),
  x: z.number().min(-100).max(1000),
  y: z.number().min(-100).max(1000),
  w: z.number().min(0.5).max(1000),
  h: z.number().min(0.2).max(1000),
  rotation: z.number().min(-180).max(180).default(0),
  opacity: z.number().min(0).max(1).default(1),
  locked: z.boolean().default(false),
  hidden: z.boolean().default(false),
};

export const textElementSchema = z.object({
  ...baseElement,
  type: z.literal("text"),
  /** Static text with {{placeholders}}, e.g. "Awarded to {{studentName|upper}}". */
  content: z.string().max(4000),
  fontFamily: fontFamilySchema.default("Helvetica"),
  fontSize: z.number().min(4).max(200).default(12),
  bold: z.boolean().default(false),
  italic: z.boolean().default(false),
  color: hexColor.default("#000000"),
  align: z.enum(["left", "center", "right"]).default("left"),
  verticalAlign: z.enum(["top", "middle", "bottom"]).default("top"),
  lineHeight: z.number().min(0.8).max(3).default(1.25),
  uppercase: z.boolean().default(false),
  /** Shrink the font until the text fits on one line (for long names). */
  autoShrink: z.boolean().default(false),
});

export const imageElementSchema = z.object({
  ...baseElement,
  type: z.literal("image"),
  assetId: uuid.nullable(),
  fit: z.enum(["contain", "cover", "stretch"]).default("contain"),
});

export const qrElementSchema = z.object({
  ...baseElement,
  type: z.literal("qr"),
  foreground: hexColor.default("#000000"),
  background: optionalColor.default("#FFFFFF"),
  /** Quiet zone in modules. */
  margin: z.number().int().min(0).max(4).default(1),
  errorCorrection: z.enum(["L", "M", "Q", "H"]).default("M"),
});

export const rectElementSchema = z.object({
  ...baseElement,
  type: z.literal("rect"),
  fill: optionalColor.default(null),
  stroke: optionalColor.default("#000000"),
  strokeWidth: z.number().min(0).max(20).default(1),
});

export const ellipseElementSchema = z.object({
  ...baseElement,
  type: z.literal("ellipse"),
  fill: optionalColor.default(null),
  stroke: optionalColor.default("#000000"),
  strokeWidth: z.number().min(0).max(20).default(1),
});

export const lineElementSchema = z.object({
  ...baseElement,
  type: z.literal("line"),
  color: hexColor.default("#000000"),
  thickness: z.number().min(0.1).max(20).default(1),
  style: z.enum(["solid", "dashed", "dotted"]).default("solid"),
});

export const tableColumnSchema = z.object({
  /** Subject field key, or "#" for the serial number. */
  key: z.union([fieldKeySchema, z.literal("#")]),
  header: z.string().max(60),
  /** Relative width weight. */
  width: z.number().min(0.1).max(100).default(1),
  align: z.enum(["left", "center", "right"]).default("left"),
});

export const tableElementSchema = z.object({
  ...baseElement,
  type: z.literal("table"),
  columns: z.array(tableColumnSchema).min(1).max(15),
  fontFamily: fontFamilySchema.default("Helvetica"),
  fontSize: z.number().min(4).max(24).default(9),
  color: hexColor.default("#000000"),
  headerBold: z.boolean().default(true),
  headerFill: optionalColor.default("#E6ECF5"),
  headerColor: hexColor.default("#000000"),
  borderColor: hexColor.default("#000000"),
  borderWidth: z.number().min(0).max(5).default(0.5),
  /** Preferred row height in mm. Rows shrink if the subjects do not fit. */
  rowHeight: z.number().min(3).max(30).default(7),
  zebraFill: optionalColor.default(null),
});

export const templateElementSchema = z.discriminatedUnion("type", [
  textElementSchema,
  imageElementSchema,
  qrElementSchema,
  rectElementSchema,
  ellipseElementSchema,
  lineElementSchema,
  tableElementSchema,
]);

export const templateFieldSchema = z.object({
  key: fieldKeySchema,
  label: z.string().min(1).max(60),
  required: z.boolean().default(false),
  sample: z.string().max(200).default(""),
});

export const subjectFieldSchema = z.object({
  key: fieldKeySchema,
  label: z.string().min(1).max(60),
  sample: z.string().max(120).default(""),
});

export const templateDefinitionSchema = z.object({
  schemaVersion: z.literal(1),
  page: z.object({
    size: z.enum(Object.keys(PAGE_SIZES) as [PageSize, ...PageSize[]]).default("A4"),
    orientation: z.enum(["portrait", "landscape"]).default("portrait"),
    background: hexColor.default("#FFFFFF"),
    backgroundAssetId: uuid.nullable().default(null),
  }),
  fields: z.array(templateFieldSchema).max(60),
  subjectFields: z.array(subjectFieldSchema).max(15).default([]),
  elements: z.array(templateElementSchema).max(400),
});

export const templateKindSchema = z.enum(DOCUMENT_KINDS);

export type TemplateDefinition = z.infer<typeof templateDefinitionSchema>;
export type TemplateElement = z.infer<typeof templateElementSchema>;
export type TemplateElementType = TemplateElement["type"];
export type TextElement = z.infer<typeof textElementSchema>;
export type ImageElement = z.infer<typeof imageElementSchema>;
export type QrElement = z.infer<typeof qrElementSchema>;
export type RectElement = z.infer<typeof rectElementSchema>;
export type EllipseElement = z.infer<typeof ellipseElementSchema>;
export type LineElement = z.infer<typeof lineElementSchema>;
export type TableElement = z.infer<typeof tableElementSchema>;
export type TableColumn = z.infer<typeof tableColumnSchema>;
export type TemplateField = z.infer<typeof templateFieldSchema>;
export type SubjectField = z.infer<typeof subjectFieldSchema>;

export function pageDimensions(page: TemplateDefinition["page"]): { width: number; height: number } {
  const size = PAGE_SIZES[page.size];
  return page.orientation === "landscape"
    ? { width: size.height, height: size.width }
    : { width: size.width, height: size.height };
}

/** Make sure the core fields exist and are required. Returns a new definition. */
export function withCoreFields(definition: TemplateDefinition): TemplateDefinition {
  const fields = [...definition.fields];
  const core: TemplateField[] = [
    { key: "studentName", label: "Student name", required: true, sample: "Aarav Sharma" },
    { key: "enrollmentNo", label: "Enrollment number", required: true, sample: "GE21CS0045" },
  ];
  for (const c of core.reverse()) {
    const idx = fields.findIndex((f) => f.key === c.key);
    if (idx === -1) fields.unshift(c);
    else fields[idx] = { ...fields[idx]!, required: true };
  }
  return { ...definition, fields };
}

/** All asset IDs referenced by a definition (images, background, custom fonts). */
export function referencedAssetIds(definition: TemplateDefinition): string[] {
  const ids = new Set<string>();
  if (definition.page.backgroundAssetId) ids.add(definition.page.backgroundAssetId);
  for (const el of definition.elements) {
    if (el.type === "image" && el.assetId) ids.add(el.assetId);
    if ((el.type === "text" || el.type === "table") && el.fontFamily.startsWith("asset:")) {
      ids.add(el.fontFamily.slice("asset:".length));
    }
  }
  return [...ids];
}
