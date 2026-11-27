import "server-only";
import type { DocumentKind, DocumentSource } from "@/lib/constants";

/** Mirrors blockchain/chaincode/safedocs/src/types.ts — keep in sync. */
export type ChainRecord = {
  schemaVersion: 1;
  id: string;
  fileHash: string;
  hashAlgorithm: "SHA-256";
  metadataHash: string;
  kind: DocumentKind;
  source: DocumentSource;
  subjectRef: string;
  batchId: string | null;
  templateId: string | null;
  supersedes: string | null;
  status: "ACTIVE" | "REVOKED";
  issuer: { mspId: string; clientId: string };
  issuedBy: string;
  issuedAt: string;
  issueTxId: string;
  revocation: { reason: string; revokedBy: string; revokedAt: string; txId: string } | null;
};

export type IssueInput = {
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
};

export type ChainHistoryEntry = {
  txId: string;
  timestamp: string;
  isDelete: boolean;
  record: ChainRecord | null;
};

export type PingResult = {
  mspId: string;
  clientId: string;
  txTimestamp: string;
  canIssue: boolean;
};

export type SubmitResult<T> = {
  result: T;
  txId: string;
  blockNumber: number | null;
};

export type PeerStatus = {
  endpoint: string;
  hostAlias: string;
  reachable: boolean;
  latencyMs: number | null;
  error?: string;
};

export type LedgerStatus = {
  driver: "fabric" | "dev";
  channel: string;
  chaincode: string;
  mspId: string;
  connectedPeer: string | null;
  peers: PeerStatus[];
  blockHeight: number | null;
  ping: PingResult | null;
  pingError?: string;
  identity: {
    subject: string;
    issuer: string;
    validFrom: string;
    validTo: string;
    daysRemaining: number;
    attributes: Record<string, string>;
  } | null;
};

export type LedgerErrorCode =
  | "INVALID_ARGUMENT"
  | "FORBIDDEN"
  | "DOCUMENT_EXISTS"
  | "HASH_EXISTS"
  | "NOT_FOUND"
  | "ALREADY_REVOKED"
  | "UNAVAILABLE"
  | "TIMEOUT"
  | "COMMIT_FAILED"
  | "UNKNOWN";

const TRANSIENT: ReadonlySet<LedgerErrorCode> = new Set(["UNAVAILABLE", "TIMEOUT", "COMMIT_FAILED", "UNKNOWN"]);

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  /** True when retrying later may succeed (network, timeouts, MVCC conflicts). */
  readonly transient: boolean;

  constructor(code: LedgerErrorCode, message: string) {
    super(message);
    this.name = "LedgerError";
    this.code = code;
    this.transient = TRANSIENT.has(code);
  }
}

export interface Ledger {
  readonly driver: "fabric" | "dev";
  issueMany(inputs: IssueInput[]): Promise<SubmitResult<ChainRecord[]>>;
  revoke(id: string, reason: string, revokedBy: string): Promise<SubmitResult<ChainRecord>>;
  query(id: string): Promise<ChainRecord | null>;
  queryByHash(fileHash: string): Promise<ChainRecord | null>;
  history(id: string): Promise<ChainHistoryEntry[]>;
  ping(): Promise<PingResult>;
  status(): Promise<LedgerStatus>;
  close(): Promise<void>;
}
