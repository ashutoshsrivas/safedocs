/**
 * Placeholder resolution shared by the designer preview and the PDF renderer.
 *
 * Syntax: {{ key }} or {{ key | formatter }}.
 *   Template fields:   {{studentName}}, {{program}}
 *   System values:     {{institution.name}}, {{institution.address}}, {{document.id}},
 *                      {{document.issueDate}}, {{document.verifyUrl}}, {{document.kind}}
 *   Formatters:        upper, lower, title, date (ISO date → "26 November 2026")
 */

export const SYSTEM_PLACEHOLDERS = [
  { key: "institution.name", label: "Institution name" },
  { key: "institution.address", label: "Institution address" },
  { key: "document.id", label: "Document ID" },
  { key: "document.issueDate", label: "Issue date (26 November 2026)" },
  { key: "document.verifyUrl", label: "Verification link" },
  { key: "document.kind", label: "Document type" },
] as const;

export const FORMATTERS = ["upper", "lower", "title", "date"] as const;

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z][\w.]*)\s*(?:\|\s*([a-z]+)\s*)?\}\}/g;

export type PlaceholderContext = {
  fields: Record<string, string | undefined>;
  system: Record<string, string | undefined>;
};

const longDate = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export function formatLongDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return iso;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? iso : longDate.format(date);
}

function applyFormatter(value: string, formatter: string | undefined): string {
  switch (formatter) {
    case "upper":
      return value.toUpperCase();
    case "lower":
      return value.toLowerCase();
    case "title":
      return value.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase());
    case "date":
      return formatLongDate(value);
    default:
      return value;
  }
}

export function resolvePlaceholders(content: string, ctx: PlaceholderContext): string {
  return content.replace(PLACEHOLDER_RE, (_, key: string, formatter: string | undefined) => {
    const raw = key.includes(".") ? ctx.system[key] : ctx.fields[key];
    return applyFormatter(raw ?? "", formatter);
  });
}

/** Keys used in a piece of content (for designer warnings about unknown fields). */
export function extractPlaceholderKeys(content: string): string[] {
  const keys: string[] = [];
  for (const match of content.matchAll(PLACEHOLDER_RE)) keys.push(match[1]!);
  return keys;
}
