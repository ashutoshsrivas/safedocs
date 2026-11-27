/**
 * Domain constants shared by the browser and the server.
 * Keep these in sync with the chaincode validation rules (blockchain/chaincode/safedocs/src/validation.ts).
 */

export const DOCUMENT_KINDS = [
  "MARKSHEET",
  "DEGREE",
  "PROVISIONAL",
  "DIPLOMA",
  "CERTIFICATE",
  "TRANSCRIPT",
  "OTHER",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  MARKSHEET: "Marksheet",
  DEGREE: "Degree",
  PROVISIONAL: "Provisional certificate",
  DIPLOMA: "Diploma",
  CERTIFICATE: "Certificate",
  TRANSCRIPT: "Transcript",
  OTHER: "Other document",
};

/** Short codes embedded in public document IDs, e.g. GEU-DEG-7K3M-9Q2X-H4PZ-R7TA */
export const DOCUMENT_KIND_CODES: Record<DocumentKind, string> = {
  MARKSHEET: "MKS",
  DEGREE: "DEG",
  PROVISIONAL: "PRV",
  DIPLOMA: "DIP",
  CERTIFICATE: "CRT",
  TRANSCRIPT: "TRN",
  OTHER: "DOC",
};

export const DOCUMENT_SOURCES = ["GENERATED", "UPLOADED"] as const;
export type DocumentSource = (typeof DOCUMENT_SOURCES)[number];

export const DOCUMENT_SOURCE_LABELS: Record<DocumentSource, string> = {
  GENERATED: "Generated from template",
  UPLOADED: "Uploaded scan",
};

export const DOCUMENT_STATUSES = ["ACTIVE", "REVOKED"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

/**
 * Pipeline: QUEUED (needs PDF) → GENERATING → STORED (file + hash saved) → ANCHORING → ANCHORED (on the ledger).
 * FAILED after the retry budget is exhausted; staff can retry from the UI.
 */
export const PIPELINE_STATUSES = ["QUEUED", "GENERATING", "STORED", "ANCHORING", "ANCHORED", "FAILED"] as const;
export type PipelineStatus = (typeof PIPELINE_STATUSES)[number];

export const PIPELINE_STATUS_LABELS: Record<PipelineStatus, string> = {
  QUEUED: "Waiting to generate",
  GENERATING: "Generating PDF",
  STORED: "Waiting for blockchain",
  ANCHORING: "Writing to blockchain",
  ANCHORED: "Registered on blockchain",
  FAILED: "Failed",
};

export const ROLES = ["SUPER_ADMIN", "ISSUER", "VIEWER"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: "Administrator",
  ISSUER: "Issuer",
  VIEWER: "Viewer",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  SUPER_ADMIN: "Everything, including users, revocation, audit log and network status.",
  ISSUER: "Design templates, generate and upload documents.",
  VIEWER: "Read-only access to documents and batches.",
};

export const PERMISSIONS = {
  "documents:read": ["SUPER_ADMIN", "ISSUER", "VIEWER"],
  "documents:issue": ["SUPER_ADMIN", "ISSUER"],
  "documents:revoke": ["SUPER_ADMIN"],
  "templates:read": ["SUPER_ADMIN", "ISSUER", "VIEWER"],
  "templates:write": ["SUPER_ADMIN", "ISSUER"],
  "users:manage": ["SUPER_ADMIN"],
  "audit:read": ["SUPER_ADMIN"],
  "network:read": ["SUPER_ADMIN", "ISSUER"],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** Core fields every document carries (used for search, indexing and the on-chain subject reference). */
export const CORE_FIELDS = [
  { key: "studentName", label: "Student name" },
  { key: "enrollmentNo", label: "Enrollment number" },
] as const;

export const LIMITS = {
  /** Maximum documents in one generated batch. */
  maxBatchRows: 5000,
  /** Maximum documents per ledger transaction (chaincode enforces 100). */
  ledgerChunk: 50,
  /** Maximum template asset size in bytes. */
  maxAssetBytes: 4 * 1024 * 1024,
  /** Maximum CSV upload size in bytes. */
  maxCsvBytes: 10 * 1024 * 1024,
  /** Maximum documents in one merged print PDF. */
  maxMergedDocs: 500,
} as const;

/** Regex shared with the chaincode. */
export const DOCUMENT_ID_PATTERN = /^[A-Z0-9][A-Z0-9-]{5,63}$/;
export const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;
