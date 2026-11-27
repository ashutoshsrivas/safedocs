import "server-only";
import { DOCUMENT_KIND_CODES, type DocumentKind, type DocumentSource } from "@/lib/constants";
import type { DocumentMetadata } from "@/server/db/schema";
import { env } from "@/server/env";
import { hmacHex, randomBase32, sha256Hex } from "@/server/security/crypto";

/**
 * Deterministic JSON: object keys sorted, no whitespace, strings NFC-normalised.
 * The SHA-256 of this string is what gets anchored on-chain as `metadataHash`, so the
 * off-chain record shown on the verification page can be proven unmodified.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") return JSON.stringify(value);
  if (typeof value === "string") return JSON.stringify(value.normalize("NFC"));
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  throw new Error(`Cannot canonicalise value of type ${typeof value}`);
}

export function hashMetadata(metadata: DocumentMetadata): string {
  return sha256Hex(canonicalJson(metadata));
}

export function normalizeEnrollment(value: string): string {
  return value.normalize("NFKC").trim().toUpperCase().replace(/\s+/g, "");
}

/** Keyed hash of the enrollment number: links a student's records on-chain without revealing who they are. */
export function subjectRefFor(enrollmentNo: string): string {
  return hmacHex(env().HASH_PEPPER, `enrollment:v1:${normalizeEnrollment(enrollmentNo)}`);
}

/** e.g. GEU-DEG-7K3M-9Q2X-H4PZ-R7TA (80 random bits, Crockford base32). */
export function newDocumentId(kind: DocumentKind): string {
  const random = randomBase32(16);
  const groups = random.match(/.{4}/g)!.join("-");
  return `${env().DOC_ID_PREFIX}-${DOCUMENT_KIND_CODES[kind]}-${groups}`;
}

function cleanRecord(values: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    out[key] = String(value).normalize("NFC").trim();
  }
  return out;
}

export function buildMetadata(input: {
  id: string;
  kind: DocumentKind;
  source: DocumentSource;
  issueDate: string;
  fields: Record<string, string>;
  subjects: Record<string, string>[];
  template: { id: string; version: number; definitionHash: string } | null;
}): DocumentMetadata {
  const fields = cleanRecord(input.fields);
  return {
    v: 1,
    id: input.id,
    kind: input.kind,
    source: input.source,
    institution: env().INSTITUTION_NAME,
    issueDate: input.issueDate,
    student: { name: fields.studentName ?? "", enrollmentNo: fields.enrollmentNo ?? "" },
    fields,
    subjects: input.subjects.map(cleanRecord),
    template: input.template
      ? { id: input.template.id, version: String(input.template.version), definitionHash: input.template.definitionHash }
      : null,
  };
}
