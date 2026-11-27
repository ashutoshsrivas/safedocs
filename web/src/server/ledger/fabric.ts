import "server-only";
import { createPrivateKey, X509Certificate } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import {
  CommitError,
  CommitStatusError,
  connect,
  EndorseError,
  GatewayError,
  hash,
  signers,
  type Contract,
  type Gateway,
  type Network,
} from "@hyperledger/fabric-gateway";
import { common } from "@hyperledger/fabric-protos";
import type { Env } from "@/server/env";
import { logger } from "@/server/logger";
import {
  LedgerError,
  type ChainHistoryEntry,
  type ChainRecord,
  type IssueInput,
  type Ledger,
  type LedgerErrorCode,
  type LedgerStatus,
  type PeerStatus,
  type PingResult,
  type SubmitResult,
} from "./types";

type PeerTarget = { endpoint: string; hostAlias: string };

type Connection = {
  peer: PeerTarget;
  client: grpc.Client;
  gateway: Gateway;
  network: Network;
  contract: Contract;
};

type IdentityMaterial = { cert: Buffer; key: Buffer; tlsCa: Buffer };

const CHAINCODE_CODES: LedgerErrorCode[] = [
  "INVALID_ARGUMENT",
  "FORBIDDEN",
  "DOCUMENT_EXISTS",
  "HASH_EXISTS",
  "NOT_FOUND",
  "ALREADY_REVOKED",
];
const CHAINCODE_CODE_RE = new RegExp(`(${CHAINCODE_CODES.join("|")}):\\s*([^\\n]*)`);

const utf8 = new TextDecoder();

export function parsePeers(spec: string): PeerTarget[] {
  const peers = spec
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const [endpoint, alias] = entry.split("#");
      const host = endpoint!.split(":")[0]!;
      return { endpoint: endpoint!, hostAlias: alias ?? host };
    });
  if (peers.length === 0) throw new Error("FABRIC_PEERS must list at least one peer");
  return peers;
}

async function readKey(keyPath: string): Promise<Buffer> {
  const info = await stat(keyPath);
  if (!info.isDirectory()) return readFile(keyPath);
  // Fabric CA keystores contain a single *_sk file.
  const files = (await readdir(keyPath)).filter((f) => !f.startsWith("."));
  if (files.length !== 1) throw new Error(`Expected exactly one private key in ${keyPath}, found ${files.length}`);
  return readFile(path.join(keyPath, files[0]!));
}

/** Map any gateway / gRPC failure to a LedgerError with a stable code. */
export function toLedgerError(err: unknown): LedgerError {
  if (err instanceof LedgerError) return err;

  const texts: string[] = [];
  if (err instanceof Error) texts.push(err.message);
  if (err instanceof GatewayError) {
    for (const d of err.details ?? []) texts.push(d.message);
  }
  const combined = texts.join("\n");
  const match = CHAINCODE_CODE_RE.exec(combined);
  if (match) return new LedgerError(match[1] as LedgerErrorCode, match[2]!.trim() || match[1]!);

  if (err instanceof CommitError) {
    return new LedgerError("COMMIT_FAILED", `Transaction ${err.transactionId} was rejected by validation (code ${err.code})`);
  }
  if (err instanceof GatewayError || (err as { code?: unknown })?.code !== undefined) {
    const code = (err as { code?: number }).code;
    if (code === grpc.status.UNAVAILABLE) return new LedgerError("UNAVAILABLE", "Blockchain peer is unreachable");
    if (code === grpc.status.DEADLINE_EXCEEDED) return new LedgerError("TIMEOUT", "Blockchain request timed out");
  }
  return new LedgerError("UNKNOWN", combined || "Unknown blockchain error");
}

function isConnectivityFailure(err: unknown): boolean {
  const code = (err as { code?: number })?.code;
  return code === grpc.status.UNAVAILABLE || code === grpc.status.DEADLINE_EXCEEDED;
}

function waitForReady(client: grpc.Client, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    client.waitForReady(Date.now() + timeoutMs, (error) => (error ? reject(error) : resolve()));
  });
}

/** Fabric CA embeds enrollment attributes as JSON in extension 1.2.3.4.5.6.7.8.1. */
function certAttributes(cert: Buffer): Record<string, string> {
  try {
    const der = new X509Certificate(cert).raw;
    const text = der.toString("latin1");
    const start = text.indexOf('{"attrs":');
    if (start === -1) return {};
    let depth = 0;
    for (let i = start; i < text.length; i++) {
      if (text[i] === "{") depth++;
      if (text[i] === "}" && --depth === 0) {
        const parsed = JSON.parse(text.slice(start, i + 1)) as { attrs?: Record<string, string> };
        return parsed.attrs ?? {};
      }
    }
  } catch {
    // Attributes are informational only.
  }
  return {};
}

export class FabricLedger implements Ledger {
  readonly driver = "fabric" as const;

  private readonly peers: PeerTarget[];
  private preferred = 0;
  private conn: Connection | null = null;
  private connecting: Promise<Connection> | null = null;
  private material: Promise<IdentityMaterial> | null = null;

  constructor(private readonly config: Env) {
    this.peers = parsePeers(config.FABRIC_PEERS);
  }

  private loadMaterial(): Promise<IdentityMaterial> {
    this.material ??= (async () => {
      const [cert, key, tlsCa] = await Promise.all([
        readFile(this.config.FABRIC_CERT_PATH!),
        readKey(this.config.FABRIC_KEY_PATH!),
        readFile(this.config.FABRIC_TLS_CA_PATH!),
      ]);
      return { cert, key, tlsCa };
    })().catch((err) => {
      this.material = null;
      throw new LedgerError("UNAVAILABLE", `Cannot read Fabric identity files: ${(err as Error).message}`);
    });
    return this.material;
  }

  private newClient(peer: PeerTarget, tlsCa: Buffer): grpc.Client {
    return new grpc.Client(peer.endpoint, grpc.credentials.createSsl(tlsCa), {
      "grpc.ssl_target_name_override": peer.hostAlias,
      "grpc.default_authority": peer.hostAlias,
      "grpc.keepalive_time_ms": 120_000,
      "grpc.keepalive_timeout_ms": 20_000,
      "grpc.max_receive_message_length": 32 * 1024 * 1024,
    });
  }

  private async open(): Promise<Connection> {
    const { cert, key, tlsCa } = await this.loadMaterial();
    const signer = signers.newPrivateKeySigner(createPrivateKey(key));
    let lastError: unknown;

    for (let i = 0; i < this.peers.length; i++) {
      const index = (this.preferred + i) % this.peers.length;
      const peer = this.peers[index]!;
      const client = this.newClient(peer, tlsCa);
      try {
        await waitForReady(client, 5000);
        const gateway = connect({
          client,
          identity: { mspId: this.config.FABRIC_MSP_ID, credentials: cert },
          signer,
          hash: hash.sha256,
          evaluateOptions: () => ({ deadline: Date.now() + this.config.FABRIC_EVALUATE_TIMEOUT_MS }),
          endorseOptions: () => ({ deadline: Date.now() + this.config.FABRIC_ENDORSE_TIMEOUT_MS }),
          submitOptions: () => ({ deadline: Date.now() + this.config.FABRIC_SUBMIT_TIMEOUT_MS }),
          commitStatusOptions: () => ({ deadline: Date.now() + this.config.FABRIC_COMMIT_TIMEOUT_MS }),
        });
        const network = gateway.getNetwork(this.config.FABRIC_CHANNEL);
        const contract = network.getContract(this.config.FABRIC_CHAINCODE);
        this.preferred = index;
        logger.info("connected to fabric peer", { peer: peer.endpoint });
        return { peer, client, gateway, network, contract };
      } catch (err) {
        lastError = err;
        client.close();
        logger.warn("fabric peer unreachable, trying next", { peer: peer.endpoint, err });
      }
    }
    throw new LedgerError(
      "UNAVAILABLE",
      `No Fabric peer is reachable (${this.peers.map((p) => p.endpoint).join(", ")}): ${(lastError as Error)?.message ?? "unknown"}`,
    );
  }

  private async connection(): Promise<Connection> {
    if (this.conn) return this.conn;
    this.connecting ??= this.open()
      .then((c) => {
        this.conn = c;
        return c;
      })
      .finally(() => {
        this.connecting = null;
      });
    return this.connecting;
  }

  private drop() {
    if (!this.conn) return;
    this.conn.gateway.close();
    this.conn.client.close();
    this.conn = null;
    this.preferred = (this.preferred + 1) % this.peers.length;
  }

  /** Evaluate (read-only) with failover across peers. */
  private async evaluate(name: string, args: string[], contractName?: string): Promise<Uint8Array> {
    let lastError: unknown;
    for (let attempt = 0; attempt < this.peers.length; attempt++) {
      const conn = await this.connection();
      try {
        const contract = contractName ? conn.network.getContract(contractName) : conn.contract;
        return await contract.evaluateTransaction(name, ...args);
      } catch (err) {
        lastError = err;
        if (!isConnectivityFailure(err)) throw toLedgerError(err);
        this.drop();
      }
    }
    throw toLedgerError(lastError);
  }

  /**
   * Endorse, submit to the orderer and wait for commit. Fails over to another peer only when
   * endorsement could not reach the peer (nothing was sent to the orderer yet), so a submit is
   * never silently duplicated. Callers reconcile "maybe committed" failures by querying.
   */
  private async submit(name: string, args: string[]): Promise<SubmitResult<unknown>> {
    let lastError: unknown;
    for (let attempt = 0; attempt < this.peers.length; attempt++) {
      const conn = await this.connection();
      try {
        const submitted = await conn.contract.submitAsync(name, { arguments: args });
        const result = submitted.getResult();
        let status;
        try {
          status = await submitted.getStatus();
        } catch (err) {
          if (err instanceof CommitStatusError) {
            throw new LedgerError(
              "TIMEOUT",
              `Transaction ${submitted.getTransactionId()} was sent but its commit status is unknown`,
            );
          }
          throw err;
        }
        if (!status.successful) {
          throw new LedgerError(
            "COMMIT_FAILED",
            `Transaction ${status.transactionId} was rejected by the network (validation code ${status.code})`,
          );
        }
        return {
          result: JSON.parse(utf8.decode(result)) as unknown,
          txId: status.transactionId,
          blockNumber: Number(status.blockNumber),
        };
      } catch (err) {
        lastError = err;
        if (err instanceof EndorseError && isConnectivityFailure(err)) {
          this.drop();
          continue;
        }
        throw toLedgerError(err);
      }
    }
    throw toLedgerError(lastError);
  }

  async issueMany(inputs: IssueInput[]): Promise<SubmitResult<ChainRecord[]>> {
    if (inputs.length === 0) throw new LedgerError("INVALID_ARGUMENT", "Nothing to issue");
    const res = await this.submit("IssueDocuments", [JSON.stringify(inputs)]);
    return { ...res, result: res.result as ChainRecord[] };
  }

  async revoke(id: string, reason: string, revokedBy: string): Promise<SubmitResult<ChainRecord>> {
    const res = await this.submit("RevokeDocument", [id, reason, revokedBy]);
    return { ...res, result: res.result as ChainRecord };
  }

  async query(id: string): Promise<ChainRecord | null> {
    const raw = await this.evaluate("QueryDocument", [id]);
    const parsed = JSON.parse(utf8.decode(raw)) as { found: boolean; record?: ChainRecord };
    return parsed.found ? parsed.record! : null;
  }

  async queryByHash(fileHash: string): Promise<ChainRecord | null> {
    const raw = await this.evaluate("QueryByHash", [fileHash]);
    const parsed = JSON.parse(utf8.decode(raw)) as { found: boolean; record?: ChainRecord };
    return parsed.found ? parsed.record! : null;
  }

  async history(id: string): Promise<ChainHistoryEntry[]> {
    const raw = await this.evaluate("GetDocumentHistory", [id]);
    return JSON.parse(utf8.decode(raw)) as ChainHistoryEntry[];
  }

  async ping(): Promise<PingResult> {
    const raw = await this.evaluate("Ping", []);
    return JSON.parse(utf8.decode(raw)) as PingResult;
  }

  async status(): Promise<LedgerStatus> {
    const material = await this.loadMaterial().catch(() => null);

    const peers: PeerStatus[] = await Promise.all(
      this.peers.map(async (peer) => {
        if (!material) return { ...peer, reachable: false, latencyMs: null, error: "identity files unreadable" };
        const client = this.newClient(peer, material.tlsCa);
        const started = performance.now();
        try {
          await waitForReady(client, 3000);
          return { ...peer, reachable: true, latencyMs: Math.round(performance.now() - started) };
        } catch (err) {
          return { ...peer, reachable: false, latencyMs: null, error: (err as Error).message };
        } finally {
          client.close();
        }
      }),
    );

    let blockHeight: number | null = null;
    let ping: PingResult | null = null;
    let pingError: string | undefined;
    try {
      ping = await this.ping();
      const info = await this.evaluate("GetChainInfo", [this.config.FABRIC_CHANNEL], "qscc");
      blockHeight = common.BlockchainInfo.deserializeBinary(info).getHeight();
    } catch (err) {
      pingError = (err as Error).message;
    }

    let identity: LedgerStatus["identity"] = null;
    if (material) {
      const cert = new X509Certificate(material.cert);
      const validTo = new Date(cert.validTo);
      identity = {
        subject: cert.subject.replace(/\n/g, ", "),
        issuer: cert.issuer.replace(/\n/g, ", "),
        validFrom: new Date(cert.validFrom).toISOString(),
        validTo: validTo.toISOString(),
        daysRemaining: Math.floor((validTo.getTime() - Date.now()) / 86_400_000),
        attributes: certAttributes(material.cert),
      };
    }

    return {
      driver: "fabric",
      channel: this.config.FABRIC_CHANNEL,
      chaincode: this.config.FABRIC_CHAINCODE,
      mspId: this.config.FABRIC_MSP_ID,
      connectedPeer: this.conn?.peer.endpoint ?? null,
      peers,
      blockHeight,
      ping,
      pingError,
      identity,
    };
  }

  async close(): Promise<void> {
    this.drop();
  }
}
