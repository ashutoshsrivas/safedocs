import "server-only";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "@/server/env";
import { decrypt, encrypt } from "@/server/security/crypto";

/**
 * Encrypted object storage for document files. Every object is AES-256-GCM encrypted
 * before it leaves the process, on both drivers. S3 additionally applies SSE.
 */

interface Driver {
  put(key: string, body: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

const KEY_RE = /^[a-z0-9][a-z0-9/_.-]{0,200}$/i;

function assertKey(key: string) {
  if (!KEY_RE.test(key) || key.includes("..")) throw new Error(`Invalid storage key: ${key}`);
}

class LocalDriver implements Driver {
  constructor(private readonly root: string) {}

  private resolve(key: string) {
    assertKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Storage key escapes the root");
    return full;
  }

  async put(key: string, body: Buffer) {
    const full = this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    const tmp = `${full}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, body, { mode: 0o600 });
    await rename(tmp, full);
  }

  async get(key: string) {
    return readFile(this.resolve(key));
  }

  async remove(key: string) {
    await rm(this.resolve(key), { force: true });
  }
}

class S3Driver implements Driver {
  private readonly client: S3Client;

  constructor(
    private readonly bucket: string,
    private readonly prefix: string,
    region: string,
    endpoint?: string,
  ) {
    // Credentials come from the EC2 instance role (recommended) or the standard AWS env vars.
    this.client = new S3Client({ region, endpoint, forcePathStyle: Boolean(endpoint) });
  }

  async put(key: string, body: Buffer) {
    assertKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.prefix + key,
        Body: body,
        ContentType: "application/octet-stream",
        ServerSideEncryption: "AES256",
      }),
    );
  }

  async get(key: string) {
    assertKey(key);
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
    if (!res.Body) throw new Error(`Empty object: ${key}`);
    return Buffer.from(await res.Body.transformToByteArray());
  }

  async remove(key: string) {
    assertKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
  }
}

const globalForStorage = globalThis as unknown as { __safedocsStorage?: Driver };

function driver(): Driver {
  if (!globalForStorage.__safedocsStorage) {
    const config = env();
    globalForStorage.__safedocsStorage =
      config.STORAGE_DRIVER === "s3"
        ? new S3Driver(config.S3_BUCKET!, config.S3_PREFIX, config.S3_REGION!, config.S3_ENDPOINT)
        : new LocalDriver(path.resolve(config.STORAGE_LOCAL_DIR));
  }
  return globalForStorage.__safedocsStorage;
}

export const storage = {
  async putFile(key: string, plaintext: Uint8Array): Promise<void> {
    await driver().put(key, encrypt(plaintext, "files"));
  },
  async getFile(key: string): Promise<Buffer> {
    return decrypt(await driver().get(key), "files");
  },
  async removeFile(key: string): Promise<void> {
    await driver().remove(key);
  },
};

export function documentFileKey(documentId: string): string {
  return `documents/${documentId}.pdf`;
}
