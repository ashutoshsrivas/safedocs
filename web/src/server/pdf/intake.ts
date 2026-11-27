import "server-only";
import { PDFDocument } from "pdf-lib";
import { badRequest } from "@/server/errors";
import { MM } from "./render";

const MAX_PAGES = 60;

export type IntakeResult = {
  /** Bytes that will be stored and hashed — exactly the uploaded PDF, or a PDF wrapping an image. */
  pdf: Uint8Array;
  pageCount: number;
  convertedFromImage: boolean;
};

function sniff(bytes: Uint8Array): "pdf" | "png" | "jpeg" | null {
  const head = Buffer.from(bytes.subarray(0, 1024));
  if (head.indexOf("%PDF-") !== -1) return "pdf";
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  return null;
}

/**
 * Validate an uploaded scan. PDFs are kept byte-for-byte (so the hash matches the file the
 * university holds); JPEG/PNG scans are placed on a single A4 page.
 */
export async function intakeScan(bytes: Uint8Array): Promise<IntakeResult> {
  const type = sniff(bytes);
  if (!type) throw badRequest("Only PDF, JPEG and PNG files can be registered.");

  if (type === "pdf") {
    let doc: PDFDocument;
    try {
      doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    } catch {
      throw badRequest("This PDF is damaged and cannot be opened.");
    }
    if (doc.isEncrypted) throw badRequest("Password-protected PDFs cannot be registered. Remove the password and upload again.");
    const pageCount = doc.getPageCount();
    if (pageCount < 1) throw badRequest("This PDF has no pages.");
    if (pageCount > MAX_PAGES) throw badRequest(`PDFs can have at most ${MAX_PAGES} pages.`);
    return { pdf: bytes, pageCount, convertedFromImage: false };
  }

  const pdf = await PDFDocument.create();
  const image = type === "png" ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  const landscape = image.width > image.height;
  const pageW = (landscape ? 297 : 210) * MM;
  const pageH = (landscape ? 210 : 297) * MM;
  const scale = Math.min(pageW / image.width, pageH / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  const page = pdf.addPage([pageW, pageH]);
  page.drawImage(image, { x: (pageW - w) / 2, y: (pageH - h) / 2, width: w, height: h });
  pdf.setProducer("SafeDocs");
  pdf.setTitle("Scanned document");
  return { pdf: await pdf.save(), pageCount: 1, convertedFromImage: true };
}
