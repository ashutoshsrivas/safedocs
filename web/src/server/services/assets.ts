import "server-only";
import fontkit from "@pdf-lib/fontkit";
import { desc, eq, inArray } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { LIMITS } from "@/lib/constants";
import { db } from "@/server/db";
import { assets } from "@/server/db/schema";
import { badRequest, notFound, tooLarge } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import type { RenderAssets } from "@/server/pdf/render";
import { sha256Hex } from "@/server/security/crypto";
import type { RequestMeta } from "@/server/security/request";
import { recordAudit } from "./audit";

export type AssetSummary = { id: string; kind: "IMAGE" | "FONT"; name: string; mimeType: string; size: number; createdAt: Date };

function detect(bytes: Buffer): { kind: "IMAGE" | "FONT"; mimeType: string } | null {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { kind: "IMAGE", mimeType: "image/png" };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { kind: "IMAGE", mimeType: "image/jpeg" };
  const sig = bytes.subarray(0, 4).toString("latin1");
  if (sig === "\u0000\u0001\u0000\u0000" || sig === "true") return { kind: "FONT", mimeType: "font/ttf" };
  if (sig === "OTTO") return { kind: "FONT", mimeType: "font/otf" };
  return null;
}

/** Store a logo, signature, seal, background artwork or TTF/OTF font for templates. */
export async function uploadAsset(
  actor: SessionUser,
  file: { name: string; bytes: Buffer },
  meta: RequestMeta,
): Promise<AssetSummary> {
  if (file.bytes.length > LIMITS.maxAssetBytes) throw tooLarge("Assets can be at most 4 MB.");
  const type = detect(file.bytes);
  if (!type) throw badRequest("Upload a PNG or JPEG image, or a TTF/OTF font.");

  // Prove the file is usable by the PDF engine before accepting it.
  try {
    const probe = await PDFDocument.create();
    if (type.kind === "FONT") {
      probe.registerFontkit(fontkit);
      await probe.embedFont(file.bytes, { subset: true });
    } else if (type.mimeType === "image/png") {
      await probe.embedPng(file.bytes);
    } else {
      await probe.embedJpg(file.bytes);
    }
  } catch {
    throw badRequest(type.kind === "FONT" ? "This font file cannot be used." : "This image is damaged or uses an unsupported format.");
  }

  const [row] = await db
    .insert(assets)
    .values({
      kind: type.kind,
      name: file.name.slice(0, 120) || "asset",
      mimeType: type.mimeType,
      size: file.bytes.length,
      sha256: sha256Hex(file.bytes),
      data: file.bytes,
      createdBy: actor.id,
    })
    .returning({ id: assets.id, kind: assets.kind, name: assets.name, mimeType: assets.mimeType, size: assets.size, createdAt: assets.createdAt });
  await recordAudit({ actor, action: "asset.uploaded", targetType: "asset", targetId: row!.id, details: { name: row!.name, kind: row!.kind }, meta });
  return row!;
}

export async function listAssets(): Promise<AssetSummary[]> {
  return db
    .select({ id: assets.id, kind: assets.kind, name: assets.name, mimeType: assets.mimeType, size: assets.size, createdAt: assets.createdAt })
    .from(assets)
    .orderBy(desc(assets.createdAt))
    .limit(500);
}

export async function getAssetData(id: string): Promise<{ mimeType: string; data: Buffer; sha256: string }> {
  const [row] = await db
    .select({ mimeType: assets.mimeType, data: assets.data, sha256: assets.sha256 })
    .from(assets)
    .where(eq(assets.id, id))
    .limit(1);
  if (!row) throw notFound("Asset not found.");
  return row;
}

export async function loadRenderAssets(ids: string[]): Promise<RenderAssets> {
  const map: RenderAssets = new Map();
  if (ids.length === 0) return map;
  const rows = await db
    .select({ id: assets.id, kind: assets.kind, mimeType: assets.mimeType, data: assets.data })
    .from(assets)
    .where(inArray(assets.id, ids));
  for (const row of rows) map.set(row.id, { kind: row.kind, mimeType: row.mimeType, data: new Uint8Array(row.data) });
  return map;
}

export async function assertAssetsExist(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const rows = await db.select({ id: assets.id }).from(assets).where(inArray(assets.id, ids));
  const found = new Set(rows.map((r) => r.id));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length) throw badRequest(`The template references assets that do not exist: ${missing.join(", ")}`);
}
