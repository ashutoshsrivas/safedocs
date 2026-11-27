import { invalid } from './errors';
import { DOCUMENT_KINDS, DOCUMENT_SOURCES, DocumentKind, DocumentSource, IssueRequest } from './types';

export const MAX_BATCH_SIZE = 100;
/** Hard cap on raw JSON arguments to keep proposals small and cheap to validate. */
export const MAX_ARGUMENT_BYTES = 512 * 1024;

const ID_PATTERN = /^[A-Z0-9][A-Z0-9-]{5,63}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const REF_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const ISSUE_FIELDS = new Set([
  'id',
  'fileHash',
  'metadataHash',
  'kind',
  'source',
  'subjectRef',
  'batchId',
  'templateId',
  'supersedes',
  'issuedBy',
]);

export function parseJsonArgument(raw: string, name: string): unknown {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw invalid(`${name} must be a non-empty JSON string`);
  }
  if (Buffer.byteLength(raw, 'utf8') > MAX_ARGUMENT_BYTES) {
    throw invalid(`${name} exceeds ${MAX_ARGUMENT_BYTES} bytes`);
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw invalid(`${name} is not valid JSON`);
  }
}

export function assertDocumentId(value: unknown, field = 'id'): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw invalid(`${field} must match ${ID_PATTERN.source}`);
  }
  return value;
}

export function assertSha256(value: unknown, field: string): string {
  if (typeof value !== 'string' || !SHA256_PATTERN.test(value)) {
    throw invalid(`${field} must be a lowercase hex SHA-256 digest (64 chars)`);
  }
  return value;
}

export function assertText(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string') {
    throw invalid(`${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw invalid(`${field} must be between ${min} and ${max} characters`);
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw invalid(`${field} must not contain control characters`);
  }
  return trimmed;
}

function optionalRef(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string' || !REF_PATTERN.test(value)) {
    throw invalid(`${field} must match ${REF_PATTERN.source}`);
  }
  return value;
}

function assertKind(value: unknown): DocumentKind {
  if (typeof value !== 'string' || !(DOCUMENT_KINDS as readonly string[]).includes(value)) {
    throw invalid(`kind must be one of ${DOCUMENT_KINDS.join(', ')}`);
  }
  return value as DocumentKind;
}

function assertSource(value: unknown): DocumentSource {
  if (typeof value !== 'string' || !(DOCUMENT_SOURCES as readonly string[]).includes(value)) {
    throw invalid(`source must be one of ${DOCUMENT_SOURCES.join(', ')}`);
  }
  return value as DocumentSource;
}

/**
 * Strictly validates one issue request. Unknown properties are rejected so
 * nothing unexpected (for example personal data) ever lands on the ledger.
 */
export function parseIssueRequest(input: unknown, position?: number): IssueRequest {
  const where = position === undefined ? '' : ` (record ${position})`;
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid(`issue request${where} must be a JSON object`);
  }
  const candidate = input as Record<string, unknown>;
  const unknown = Object.keys(candidate).filter((key) => !ISSUE_FIELDS.has(key));
  if (unknown.length > 0) {
    throw invalid(`unknown field(s)${where}: ${unknown.join(', ')}`);
  }

  try {
    const request: IssueRequest = {
      id: assertDocumentId(candidate.id),
      fileHash: assertSha256(candidate.fileHash, 'fileHash'),
      metadataHash: assertSha256(candidate.metadataHash, 'metadataHash'),
      kind: assertKind(candidate.kind),
      source: assertSource(candidate.source),
      subjectRef: assertSha256(candidate.subjectRef, 'subjectRef'),
      batchId: optionalRef(candidate.batchId, 'batchId'),
      templateId: optionalRef(candidate.templateId, 'templateId'),
      supersedes: optionalRef(candidate.supersedes, 'supersedes'),
      issuedBy: assertText(candidate.issuedBy, 'issuedBy', 1, 128),
    };
    if (request.supersedes !== null && request.supersedes === request.id) {
      throw invalid('a document cannot supersede itself');
    }
    return request;
  } catch (error) {
    if (where && error instanceof Error) {
      error.message = `${error.message}${where}`;
    }
    throw error;
  }
}
