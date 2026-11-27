import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Env } from "@/server/env";
import { logger } from "@/server/logger";
import {
  LedgerError,
  type ChainHistoryEntry,
  type ChainRecord,
  type IssueInput,
  type Ledger,
  type LedgerStatus,
  type PingResult,
  type SubmitResult,
} from "./types";

/**
 * DEVELOPMENT ONLY. A single-process, hash-chained JSON file that mimics the chaincode
 * semantics so the app can be exercised without a Fabric network. It is NOT a blockchain:
 * there is no consensus, no endorsement and no tamper resistance. env.ts refuses it in production.
 */

type Block = { number: number; prevHash: string; hash: string; txId: string; timestamp: string; writes: string[] };

type DevState = {
  blocks: Block[];
  documents: Record<string, ChainRecord>;
  hashIndex: Record<string, string>;
  history: Record<string, ChainHistoryEntry[]>;
};

const EMPTY: DevState = { blocks: [], documents: {}, hashIndex: {}, history: {} };

export class DevLedger implements Ledger {
  readonly driver = "dev" as const;
  private state: DevState | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly file: string;

  constructor(private readonly config: Env) {
    this.file = path.resolve(config.DEV_LEDGER_FILE);
    logger.warn("DEVELOPMENT LEDGER ACTIVE — documents are not anchored on a blockchain", { file: this.file });
  }

  private async load(): Promise<DevState> {
    if (this.state) return this.state;
    try {
      this.state = JSON.parse(await readFile(this.file, "utf8")) as DevState;
    } catch {
      this.state = structuredClone(EMPTY);
    }
    return this.state;
  }

  private async persist(state: DevState) {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(state), { mode: 0o600 });
    await rename(tmp, this.file);
  }

  /** Serialise writes like an ordering service would. */
  private exclusive<T>(fn: (state: DevState) => Promise<T> | T): Promise<T> {
    const run = this.queue.then(async () => fn(await this.load()));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private commit(state: DevState, writes: string[]): { txId: string; blockNumber: number; timestamp: string } {
    const txId = randomBytes(32).toString("hex");
    const timestamp = new Date().toISOString();
    const prev = state.blocks.at(-1);
    const number = (prev?.number ?? -1) + 1;
    const prevHash = prev?.hash ?? "0".repeat(64);
    const hash = createHash("sha256").update(`${number}|${prevHash}|${txId}|${timestamp}|${writes.join(",")}`).digest("hex");
    state.blocks.push({ number, prevHash, hash, txId, timestamp, writes });
    return { txId, blockNumber: number, timestamp };
  }

  async issueMany(inputs: IssueInput[]): Promise<SubmitResult<ChainRecord[]>> {
    return this.exclusive(async (state) => {
      const ids = new Set<string>();
      const hashes = new Set<string>();
      for (const input of inputs) {
        if (state.documents[input.id] || ids.has(input.id)) {
          throw new LedgerError("DOCUMENT_EXISTS", `document ${input.id} already exists`);
        }
        const existing = state.hashIndex[input.fileHash];
        if (existing || hashes.has(input.fileHash)) {
          throw new LedgerError("HASH_EXISTS", `fileHash ${input.fileHash} is already registered as ${existing ?? input.id}`);
        }
        ids.add(input.id);
        hashes.add(input.fileHash);
      }
      const { txId, blockNumber, timestamp } = this.commit(state, [...ids]);
      const records = inputs.map<ChainRecord>((input) => ({
        schemaVersion: 1,
        ...input,
        hashAlgorithm: "SHA-256",
        status: "ACTIVE",
        issuer: { mspId: this.config.FABRIC_MSP_ID, clientId: "dev-ledger" },
        issuedAt: timestamp,
        issueTxId: txId,
        revocation: null,
      }));
      for (const record of records) {
        state.documents[record.id] = record;
        state.hashIndex[record.fileHash] = record.id;
        state.history[record.id] = [{ txId, timestamp, isDelete: false, record }];
      }
      await this.persist(state);
      return { result: records, txId, blockNumber };
    });
  }

  async revoke(id: string, reason: string, revokedBy: string): Promise<SubmitResult<ChainRecord>> {
    return this.exclusive(async (state) => {
      const record = state.documents[id];
      if (!record) throw new LedgerError("NOT_FOUND", `document ${id} does not exist`);
      if (record.status === "REVOKED") throw new LedgerError("ALREADY_REVOKED", `document ${id} is already revoked`);
      const { txId, blockNumber, timestamp } = this.commit(state, [id]);
      const updated: ChainRecord = {
        ...record,
        status: "REVOKED",
        revocation: { reason, revokedBy, revokedAt: timestamp, txId },
      };
      state.documents[id] = updated;
      state.history[id] = [...(state.history[id] ?? []), { txId, timestamp, isDelete: false, record: updated }];
      await this.persist(state);
      return { result: updated, txId, blockNumber };
    });
  }

  async query(id: string): Promise<ChainRecord | null> {
    return (await this.load()).documents[id] ?? null;
  }

  async queryByHash(fileHash: string): Promise<ChainRecord | null> {
    const state = await this.load();
    const id = state.hashIndex[fileHash];
    return id ? (state.documents[id] ?? null) : null;
  }

  async history(id: string): Promise<ChainHistoryEntry[]> {
    return (await this.load()).history[id] ?? [];
  }

  async ping(): Promise<PingResult> {
    return { mspId: this.config.FABRIC_MSP_ID, clientId: "dev-ledger", txTimestamp: new Date().toISOString(), canIssue: true };
  }

  async status(): Promise<LedgerStatus> {
    const state = await this.load();
    return {
      driver: "dev",
      channel: "dev-ledger",
      chaincode: "dev-ledger",
      mspId: this.config.FABRIC_MSP_ID,
      connectedPeer: null,
      peers: [],
      blockHeight: state.blocks.length,
      ping: await this.ping(),
      identity: null,
    };
  }

  async close(): Promise<void> {
    await this.queue;
  }
}
