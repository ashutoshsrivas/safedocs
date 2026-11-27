import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { env } from "@/server/env";

export function sha256Hex(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hmacHex(key: string | Buffer, data: string): string {
  return createHmac("sha256", key).update(data).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

// ---------------------------------------------------------------------------
// Authenticated encryption (AES-256-GCM)
// Envelope: "SDE1" | 12-byte IV | 16-byte tag | ciphertext
// ---------------------------------------------------------------------------

const MAGIC = Buffer.from("SDE1");
const keyCache = new Map<string, Buffer>();

/** Derive a purpose-bound subkey from STORAGE_ENCRYPTION_KEY with HKDF-SHA256. */
function subkey(purpose: "files" | "totp"): Buffer {
  const cached = keyCache.get(purpose);
  if (cached) return cached;
  const master = Buffer.from(env().STORAGE_ENCRYPTION_KEY, "base64");
  const key = Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), `safedocs:${purpose}:v1`, 32));
  keyCache.set(purpose, key);
  return key;
}

export function encrypt(plaintext: Uint8Array, purpose: "files" | "totp"): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", subkey(purpose), iv);
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function decrypt(envelope: Uint8Array, purpose: "files" | "totp"): Buffer {
  const buf = Buffer.from(envelope);
  if (buf.length < 32 || !buf.subarray(0, 4).equals(MAGIC)) {
    throw new Error("Encrypted payload is malformed");
  }
  const iv = buf.subarray(4, 16);
  const tag = buf.subarray(16, 32);
  const decipher = createDecipheriv("aes-256-gcm", subkey(purpose), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(buf.subarray(32)), decipher.final()]);
}

export function encryptString(value: string, purpose: "totp"): string {
  return encrypt(Buffer.from(value, "utf8"), purpose).toString("base64");
}

export function decryptString(value: string, purpose: "totp"): string {
  return decrypt(Buffer.from(value, "base64"), purpose).toString("utf8");
}

// ---------------------------------------------------------------------------
// Public identifiers
// ---------------------------------------------------------------------------

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Random Crockford base32 string (5 bits per char). 16 chars = 80 bits. */
export function randomBase32(length: number): string {
  const bytes = randomBytes(Math.ceil((length * 5) / 8));
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < length) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

/** Signed, expiring token: base64url(payload).base64url(hmac) */
export function signToken(payload: Record<string, unknown>, ttlSeconds: number): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString(
    "base64url",
  );
  const sig = createHmac("sha256", env().SESSION_SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyToken<T extends Record<string, unknown>>(token: string): T | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", env().SESSION_SECRET).update(body).digest("base64url");
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { exp?: number };
    if (typeof payload.exp !== "number" || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}
