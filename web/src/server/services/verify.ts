import "server-only";
import { eq } from "drizzle-orm";
import { DOCUMENT_ID_PATTERN, DOCUMENT_KIND_LABELS, SHA256_HEX_PATTERN, type DocumentKind } from "@/lib/constants";
import { maskIdentifier } from "@/lib/utils";
import { db } from "@/server/db";
import { documents, type DocumentRow } from "@/server/db/schema";
import { env } from "@/server/env";
import { AppError, badRequest, notFound } from "@/server/errors";
import { ledger, type ChainHistoryEntry, type ChainRecord } from "@/server/ledger";
import { logger } from "@/server/logger";
import { sha256Hex } from "@/server/security/crypto";
import { storage } from "@/server/storage";
import { hashMetadata } from "./identity";

export type VerifyState = "VALID" | "REVOKED" | "NOT_FOUND" | "PENDING" | "TAMPERED" | "UNAVAILABLE";
export type CheckStatus = "pass" | "fail" | "warn";
export type VerifyCheck = { key: string; label: string; status: CheckStatus; detail: string };

export type VerifyOutcome = {
  state: VerifyState;
  documentId: string;
  checks: VerifyCheck[];
  record: ChainRecord | null;
  history: ChainHistoryEntry[];
  details: {
    studentName: string;
    enrollmentMasked: string;
    program: string | null;
    kind: DocumentKind;
    kindLabel: string;
    issueDate: string;
    source: "GENERATED" | "UPLOADED";
    institution: string;
  } | null;
  blockNumber: number | null;
  ledger: { driver: "fabric" | "dev"; channel: string; chaincode: string };
  canViewFile: boolean;
  checkedAt: string;
};

const fileCheckCache = new Map<string, { ok: boolean; at: number }>();
/** Only successful checks are cached, briefly, to absorb bursts; failures are always re-checked. */
const FILE_CHECK_TTL = 60_000;

async function storedFileMatches(doc: DocumentRow, expectedHash: string): Promise<boolean> {
  const key = `${doc.id}:${expectedHash}`;
  const cached = fileCheckCache.get(key);
  if (cached && Date.now() - cached.at < FILE_CHECK_TTL) return cached.ok;
  let ok = false;
  try {
    ok = doc.fileKey !== null && sha256Hex(await storage.getFile(doc.fileKey)) === expectedHash;
  } catch (err) {
    logger.error("could not read stored file during verification", { documentId: doc.id, err });
  }
  if (fileCheckCache.size > 5000) fileCheckCache.clear();
  if (ok) fileCheckCache.set(key, { ok, at: Date.now() });
  if (!ok) logger.error("verification: stored file does not match on-chain hash", { documentId: doc.id });
  return ok;
}

export function normalizeDocumentId(raw: string): string | null {
  const id = decodeURIComponent(raw).trim().toUpperCase();
  return DOCUMENT_ID_PATTERN.test(id) ? id : null;
}

export async function verifyDocument(rawId: string): Promise<VerifyOutcome> {
  const config = env();
  const base = {
    documentId: rawId,
    record: null,
    history: [],
    details: null,
    blockNumber: null,
    ledger: { driver: config.LEDGER_DRIVER, channel: config.FABRIC_CHANNEL, chaincode: config.FABRIC_CHAINCODE },
    canViewFile: false,
    checkedAt: new Date().toISOString(),
  } satisfies Partial<VerifyOutcome>;

  const id = normalizeDocumentId(rawId);
  if (!id) {
    return {
      ...base,
      state: "NOT_FOUND",
      checks: [{ key: "ledger", label: "Blockchain record", status: "fail", detail: "This is not a valid document ID." }],
    };
  }

  const [ledgerResult, [doc]] = await Promise.all([
    ledger()
      .query(id)
      .then((record) => ({ ok: true as const, record }))
      .catch((err: Error) => ({ ok: false as const, error: err })),
    db.select().from(documents).where(eq(documents.id, id)).limit(1),
  ]);

  if (!ledgerResult.ok) {
    logger.warn("verification could not reach ledger", { documentId: id, err: ledgerResult.error });
    return {
      ...base,
      documentId: id,
      state: "UNAVAILABLE",
      checks: [
        {
          key: "ledger",
          label: "Blockchain record",
          status: "warn",
          detail: "The blockchain network could not be reached, so this document cannot be verified right now. Try again in a few minutes.",
        },
      ],
    };
  }

  const record = ledgerResult.record;
  if (!record) {
    const pending = doc && ["QUEUED", "GENERATING", "STORED", "ANCHORING"].includes(doc.pipelineStatus);
    return {
      ...base,
      documentId: id,
      state: pending ? "PENDING" : "NOT_FOUND",
      checks: [
        {
          key: "ledger",
          label: "Blockchain record",
          status: pending ? "warn" : "fail",
          detail: pending
            ? "This document is being registered. Check again in a few minutes."
            : "No document with this ID is registered on the blockchain.",
        },
      ],
    };
  }

  const checks: VerifyCheck[] = [];
  let tampered = false;

  checks.push({
    key: "ledger",
    label: "Blockchain record",
    status: "pass",
    detail: `Registered on Hyperledger Fabric channel "${config.FABRIC_CHANNEL}" on ${new Date(record.issuedAt).toUTCString()}.`,
  });

  const issuerOk = record.issuer.mspId === config.FABRIC_MSP_ID;
  checks.push({
    key: "issuer",
    label: "Issuer",
    status: issuerOk ? "pass" : "fail",
    detail: issuerOk
      ? `Signed by ${config.INSTITUTION_NAME} (${record.issuer.mspId}).`
      : `Signed by ${record.issuer.mspId}, which is not ${config.INSTITUTION_NAME}.`,
  });
  if (!issuerOk) tampered = true;

  if (doc) {
    const detailsOk = hashMetadata(doc.metadata) === record.metadataHash;
    checks.push({
      key: "details",
      label: "Document details",
      status: detailsOk ? "pass" : "fail",
      detail: detailsOk
        ? "The details below match the fingerprint stored on the blockchain."
        : "The details held by the registry no longer match the blockchain. Do not rely on them.",
    });
    if (!detailsOk) tampered = true;

    const fileOk = await storedFileMatches(doc, record.fileHash);
    checks.push({
      key: "file",
      label: "Original file",
      status: fileOk ? "pass" : "fail",
      detail: fileOk
        ? "The archived file is identical to the one registered (SHA-256 match)."
        : "The archived file does not match the registered fingerprint.",
    });
    if (!fileOk) tampered = true;
  } else {
    checks.push({
      key: "details",
      label: "Document details",
      status: "warn",
      detail: "The blockchain record exists but the registry holds no readable details for it.",
    });
  }

  const revoked = record.status === "REVOKED";
  checks.push({
    key: "status",
    label: "Status",
    status: revoked ? "fail" : "pass",
    detail: revoked
      ? `Revoked on ${new Date(record.revocation!.revokedAt).toUTCString()}. Reason: ${record.revocation!.reason}`
      : "Active. This document has not been revoked.",
  });

  const history = await ledger()
    .history(id)
    .catch(() => [] as ChainHistoryEntry[]);

  const detailsTrusted = doc && !tampered;
  return {
    ...base,
    documentId: id,
    state: tampered ? "TAMPERED" : revoked ? "REVOKED" : "VALID",
    checks,
    record,
    history,
    details: detailsTrusted
      ? {
          studentName: doc.studentName,
          enrollmentMasked: maskIdentifier(doc.enrollmentNo),
          program: doc.program,
          kind: doc.kind,
          kindLabel: DOCUMENT_KIND_LABELS[doc.kind],
          issueDate: doc.issueDate,
          source: doc.source,
          institution: config.INSTITUTION_NAME,
        }
      : null,
    blockNumber: doc?.blockNumber ?? null,
    canViewFile: Boolean(detailsTrusted && config.VERIFY_SHOW_DOCUMENT && doc.fileKey),
  };
}

export async function verifyByFileHash(fileHash: string): Promise<{ matched: boolean; outcome: VerifyOutcome | null }> {
  const hash = fileHash.trim().toLowerCase();
  if (!SHA256_HEX_PATTERN.test(hash)) throw badRequest("Invalid file fingerprint.");
  const record = await ledger()
    .queryByHash(hash)
    .catch((err: Error) => {
      throw new AppError("LEDGER_UNAVAILABLE", `The blockchain network could not be reached: ${err.message}`);
    });
  if (!record) return { matched: false, outcome: null };
  return { matched: true, outcome: await verifyDocument(record.id) };
}

/** Stream the archived PDF to the public, only after re-checking it against the on-chain hash. */
export async function publicDocumentFile(rawId: string): Promise<{ id: string; bytes: Buffer }> {
  if (!env().VERIFY_SHOW_DOCUMENT) throw notFound();
  const id = normalizeDocumentId(rawId);
  if (!id) throw notFound();
  const [record, [doc]] = await Promise.all([ledger().query(id), db.select().from(documents).where(eq(documents.id, id)).limit(1)]);
  if (!record || !doc?.fileKey) throw notFound();
  if (hashMetadata(doc.metadata) !== record.metadataHash) throw notFound();
  const bytes = await storage.getFile(doc.fileKey);
  if (sha256Hex(bytes) !== record.fileHash) {
    logger.error("public file withheld: hash mismatch", { documentId: id });
    throw new AppError("INTEGRITY_FAILURE", "The archived file failed its integrity check and has been withheld.");
  }
  return { id, bytes };
}
