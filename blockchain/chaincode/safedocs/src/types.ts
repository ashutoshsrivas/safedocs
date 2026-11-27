export const DOCUMENT_KINDS = [
  'MARKSHEET',
  'DEGREE',
  'PROVISIONAL',
  'DIPLOMA',
  'CERTIFICATE',
  'TRANSCRIPT',
  'OTHER',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_SOURCES = ['GENERATED', 'UPLOADED'] as const;
export type DocumentSource = (typeof DOCUMENT_SOURCES)[number];

export type DocumentStatus = 'ACTIVE' | 'REVOKED';

/** Payload accepted by IssueDocument / IssueDocuments. */
export interface IssueRequest {
  id: string;
  fileHash: string;
  metadataHash: string;
  kind: DocumentKind;
  source: DocumentSource;
  subjectRef: string;
  batchId: string | null;
  templateId: string | null;
  supersedes: string | null;
  issuedBy: string;
}

export interface Revocation {
  reason: string;
  revokedBy: string;
  revokedAt: string;
  txId: string;
}

/** Value stored on the ledger under composite key `document`,[id]. */
export interface DocumentRecord {
  schemaVersion: 1;
  id: string;
  fileHash: string;
  hashAlgorithm: 'SHA-256';
  metadataHash: string;
  kind: DocumentKind;
  source: DocumentSource;
  subjectRef: string;
  batchId: string | null;
  templateId: string | null;
  supersedes: string | null;
  status: DocumentStatus;
  issuer: {
    mspId: string;
    clientId: string;
  };
  issuedBy: string;
  issuedAt: string;
  issueTxId: string;
  revocation: Revocation | null;
}

export type QueryResult = { found: false } | { found: true; record: DocumentRecord };

export interface HistoryEntry {
  txId: string;
  timestamp: string;
  isDelete: boolean;
  record: DocumentRecord | null;
}

export interface PingResult {
  mspId: string;
  clientId: string;
  txTimestamp: string;
  canIssue: boolean;
}
