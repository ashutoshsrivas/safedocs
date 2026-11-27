import "server-only";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import QRCode from "qrcode";
import { MM, toWinAnsi } from "./render";

export type LabelItem = {
  id: string;
  studentName: string;
  enrollmentNo: string;
  kindLabel: string;
  url: string;
};

/**
 * Printable QR sticker sheet: A4, 3 × 7 labels of 63.5 × 38.1 mm (Avery L7160 / J8160 layout),
 * for pasting verification QR codes on scanned paper documents.
 */
export async function renderLabelSheet(items: LabelItem[], institution: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);

  const cols = 3;
  const rows = 7;
  const labelW = 63.5 * MM;
  const labelH = 38.1 * MM;
  const marginX = 7.2 * MM;
  const marginTop = 15.15 * MM;
  const gapX = 2.5 * MM;
  const pageW = 210 * MM;
  const pageH = 297 * MM;
  const ink = rgb(0.08, 0.16, 0.29);
  const muted = rgb(0.36, 0.4, 0.47);

  const fit = (text: string, font: typeof regular, size: number, max: number) => {
    let t = toWinAnsi(text);
    while (t.length > 1 && font.widthOfTextAtSize(t, size) > max) t = t.slice(0, -2) + "…";
    return t;
  };

  for (let start = 0; start < items.length; start += cols * rows) {
    const page = pdf.addPage([pageW, pageH]);
    items.slice(start, start + cols * rows).forEach((item, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = marginX + col * (labelW + gapX);
      const top = pageH - marginTop - row * labelH;

      const qr = QRCode.create(item.url, { errorCorrectionLevel: "M" });
      const n = qr.modules.size;
      const side = 30 * MM;
      const unit = side / (n + 2);
      let path = "";
      for (let r = 0; r < n; r++) {
        let c = 0;
        while (c < n) {
          if (!qr.modules.data[r * n + c]) {
            c++;
            continue;
          }
          const s = c;
          while (c < n && qr.modules.data[r * n + c]) c++;
          path += `M${s + 1} ${r + 1}h${c - s}v1h-${c - s}z`;
        }
      }
      const qrTop = top - (labelH - side) / 2;
      page.drawSvgPath(path, { x: x + 2 * MM, y: qrTop, scale: unit, color: rgb(0, 0, 0) });

      const tx = x + 2 * MM + side + 2 * MM;
      const tw = labelW - (tx - x) - 2 * MM;
      let ty = top - 7 * MM;
      page.drawText(fit(item.studentName, bold, 8, tw), { x: tx, y: ty, size: 8, font: bold, color: ink });
      ty -= 4 * MM;
      page.drawText(fit(item.enrollmentNo, regular, 7, tw), { x: tx, y: ty, size: 7, font: regular, color: ink });
      ty -= 3.6 * MM;
      page.drawText(fit(item.kindLabel, regular, 6.5, tw), { x: tx, y: ty, size: 6.5, font: regular, color: muted });
      ty -= 5 * MM;
      for (const part of item.id.match(/.{1,13}/g) ?? []) {
        page.drawText(part, { x: tx, y: ty, size: 6, font: mono, color: ink });
        ty -= 3 * MM;
      }
      ty -= 1 * MM;
      page.drawText(fit(`Scan to verify. ${institution}`, regular, 5.5, tw), { x: tx, y: ty, size: 5.5, font: regular, color: muted });
    });
  }

  pdf.setTitle("Verification QR labels");
  pdf.setProducer("SafeDocs");
  return pdf.save();
}
