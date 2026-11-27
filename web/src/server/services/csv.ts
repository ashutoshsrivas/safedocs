import "server-only";
import Papa from "papaparse";
import { LIMITS } from "@/lib/constants";
import type { TemplateDefinition } from "@/lib/template/schema";
import { normalizeEnrollment } from "./identity";

export type IssuanceRecord = {
  fields: Record<string, string>;
  subjects: Record<string, string>[];
  /** Spreadsheet row numbers (header is row 1) that produced this record. */
  rows: number[];
};

export type CsvIssue = { row: number | null; message: string };

export type CsvParseResult = {
  records: IssuanceRecord[];
  errors: CsvIssue[];
  warnings: CsvIssue[];
  matchedColumns: string[];
  ignoredColumns: string[];
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
const SUBJECT_PREFIX = /^(subject|sub|course)[\s._-]+(.+)$/i;
const MAX_VALUE = 500;
const MAX_SUBJECTS = 60;

/**
 * Parse an issuance spreadsheet (CSV, UTF-8). One row per student, or one row per
 * student-subject ("long format"): rows sharing an enrollment number become one document and
 * every column prefixed `subject.` (e.g. subject.code, subject.marksObtained) becomes a marks-table row.
 * Headers can be the field key or its label, in any case.
 */
export function parseIssuanceCsv(text: string, definition: TemplateDefinition): CsvParseResult {
  const errors: CsvIssue[] = [];
  const warnings: CsvIssue[] = [];
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) => h.trim(),
  });
  for (const e of parsed.errors.slice(0, 20)) {
    errors.push({ row: typeof e.row === "number" ? e.row + 2 : null, message: e.message });
  }

  const fieldByHeader = new Map<string, string>();
  for (const f of definition.fields) {
    fieldByHeader.set(norm(f.key), f.key);
    fieldByHeader.set(norm(f.label), f.key);
  }
  const subjectByHeader = new Map<string, string>();
  for (const s of definition.subjectFields) {
    subjectByHeader.set(norm(s.key), s.key);
    subjectByHeader.set(norm(s.label), s.key);
  }

  const columns = parsed.meta.fields ?? [];
  const fieldColumns = new Map<string, string>();
  const subjectColumns = new Map<string, string>();
  const matched: string[] = [];
  const ignored: string[] = [];
  for (const header of columns) {
    const subjectMatch = SUBJECT_PREFIX.exec(header);
    const subjectKey = subjectMatch ? subjectByHeader.get(norm(subjectMatch[2]!)) : undefined;
    const fieldKey = fieldByHeader.get(norm(header));
    if (subjectKey) {
      subjectColumns.set(header, subjectKey);
      matched.push(header);
    } else if (fieldKey) {
      fieldColumns.set(header, fieldKey);
      matched.push(header);
    } else if (header) {
      ignored.push(header);
    }
  }
  if (ignored.length) warnings.push({ row: 1, message: `These columns are not used by the template: ${ignored.join(", ")}` });
  if (![...fieldColumns.values()].includes("enrollmentNo")) {
    errors.push({ row: 1, message: 'Add an "enrollmentNo" (Enrollment number) column.' });
    return { records: [], errors, warnings, matchedColumns: matched, ignoredColumns: ignored };
  }

  const byEnrollment = new Map<string, IssuanceRecord>();
  const firstRowOfField = new Map<string, number>();

  parsed.data.forEach((raw, index) => {
    const row = index + 2;
    const values: Record<string, string> = {};
    const subject: Record<string, string> = {};
    for (const [header, value] of Object.entries(raw)) {
      const v = (value ?? "").toString().trim();
      if (v.length > MAX_VALUE) {
        errors.push({ row, message: `"${header}" is longer than ${MAX_VALUE} characters.` });
        continue;
      }
      const fieldKey = fieldColumns.get(header);
      const subjectKey = subjectColumns.get(header);
      if (fieldKey) values[fieldKey] = v;
      else if (subjectKey) subject[subjectKey] = v;
    }

    const enrollment = values.enrollmentNo ? normalizeEnrollment(values.enrollmentNo) : "";
    if (!enrollment) {
      errors.push({ row, message: "Enrollment number is empty." });
      return;
    }
    values.enrollmentNo = enrollment;

    let record = byEnrollment.get(enrollment);
    if (!record) {
      record = { fields: {}, subjects: [], rows: [] };
      byEnrollment.set(enrollment, record);
    }
    record.rows.push(row);
    for (const [key, value] of Object.entries(values)) {
      if (!value) continue;
      const existing = record.fields[key];
      if (existing && existing !== value) {
        const label = definition.fields.find((f) => f.key === key)?.label ?? key;
        errors.push({
          row,
          message: `${label} "${value}" differs from row ${firstRowOfField.get(`${enrollment}|${key}`)} ("${existing}") for ${enrollment}.`,
        });
      } else if (!existing) {
        record.fields[key] = value;
        firstRowOfField.set(`${enrollment}|${key}`, row);
      }
    }
    if (Object.values(subject).some(Boolean)) {
      if (record.subjects.length >= MAX_SUBJECTS) errors.push({ row, message: `More than ${MAX_SUBJECTS} subjects for ${enrollment}.` });
      else record.subjects.push(subject);
    }
  });

  const records = [...byEnrollment.values()];
  if (records.length > LIMITS.maxBatchRows) {
    errors.push({ row: null, message: `A batch can have at most ${LIMITS.maxBatchRows} documents; this file has ${records.length}. Split it.` });
  }
  for (const record of records) {
    for (const f of definition.fields) {
      if (f.required && !record.fields[f.key]) {
        errors.push({ row: record.rows[0]!, message: `${f.label} is required (enrollment ${record.fields.enrollmentNo}).` });
      }
    }
    if (definition.subjectFields.length > 0 && record.subjects.length === 0) {
      warnings.push({ row: record.rows[0]!, message: `No subjects for ${record.fields.enrollmentNo}; the marks table will be empty.` });
    }
  }
  if (records.length === 0 && errors.length === 0) errors.push({ row: null, message: "The file has no data rows." });

  return { records, errors: errors.slice(0, 200), warnings: warnings.slice(0, 200), matchedColumns: matched, ignoredColumns: ignored };
}

/** Escape a CSV cell and neutralise spreadsheet formula injection (=, +, -, @, tab, CR). */
function cell(value: string | number | null | undefined): string {
  let v = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  return "﻿" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

export function sampleIssuanceCsv(definition: TemplateDefinition): string {
  const headers = [...definition.fields.map((f) => f.key), ...definition.subjectFields.map((s) => `subject.${s.key}`)];
  const studentValues = definition.fields.map((f) => f.sample);
  if (definition.subjectFields.length === 0) return toCsv(headers, [studentValues]);
  const subjectRows = [0, 1].map((i) =>
    definition.subjectFields.map((s) => (i === 0 ? s.sample : s.key === "code" ? "CS302" : s.key === "name" ? "Operating Systems" : s.sample)),
  );
  return toCsv(
    headers,
    subjectRows.map((subjects) => [...studentValues, ...subjects]),
  );
}
