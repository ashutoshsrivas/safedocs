import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { resolvePlaceholders } from "@/lib/template/placeholders";
import { TEMPLATE_PRESETS } from "@/lib/template/presets";
import { templateDefinitionSchema, withCoreFields } from "@/lib/template/schema";
import { hashPassword, passwordProblems, verifyPassword } from "@/server/auth/password";
import { totpCodeForTesting, generateTotpSecret, verifyTotp, currentStep } from "@/server/auth/totp";
import { renderLabelSheet } from "@/server/pdf/labels";
import { renderTemplatePdf, toWinAnsi } from "@/server/pdf/render";
import { decrypt, encrypt, randomBase32, signToken, verifyToken } from "@/server/security/crypto";
import { parseIssuanceCsv, sampleIssuanceCsv, toCsv } from "@/server/services/csv";
import { canonicalJson, newDocumentId, normalizeEnrollment, subjectRefFor } from "@/server/services/identity";

describe("canonical JSON", () => {
  it("is independent of key order and normalises Unicode", () => {
    const a = canonicalJson({ b: 1, a: { d: "é", c: [1, "x"] } });
    const b = canonicalJson({ a: { c: [1, "x"], d: "é" }, b: 1 });
    expect(a).toBe(b);
    expect(a).toBe('{"a":{"c":[1,"x"],"d":"é"},"b":1}');
  });
  it("drops undefined values", () => {
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}');
  });
});

describe("identifiers", () => {
  it("creates chaincode-compatible document IDs", () => {
    const id = newDocumentId("DEGREE");
    expect(id).toMatch(/^GEU-DEG-[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(id).toMatch(/^[A-Z0-9][A-Z0-9-]{5,63}$/);
    expect(new Set(Array.from({ length: 500 }, () => randomBase32(16))).size).toBe(500);
  });
  it("derives a stable, keyed subject reference", () => {
    expect(normalizeEnrollment(" ge21 cs0045 ")).toBe("GE21CS0045");
    expect(subjectRefFor("ge21cs0045")).toBe(subjectRefFor("GE21CS0045"));
    expect(subjectRefFor("GE21CS0045")).toMatch(/^[a-f0-9]{64}$/);
    expect(subjectRefFor("GE21CS0045")).not.toBe(subjectRefFor("GE21CS0046"));
  });
});

describe("encryption at rest", () => {
  it("round-trips and detects tampering", () => {
    const data = Buffer.from("marksheet bytes");
    const sealed = encrypt(data, "files");
    expect(decrypt(sealed, "files").toString()).toBe("marksheet bytes");
    sealed[sealed.length - 1]! ^= 1;
    expect(() => decrypt(sealed, "files")).toThrow();
  });
  it("separates key purposes", () => {
    expect(() => decrypt(encrypt(Buffer.from("x"), "files"), "totp")).toThrow();
  });
  it("signs expiring tokens", () => {
    const token = signToken({ uid: "u1" }, 60);
    expect(verifyToken<{ uid: string }>(token)?.uid).toBe("u1");
    expect(verifyToken(token.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBeNull();
    expect(verifyToken(signToken({ uid: "u1" }, -1))).toBeNull();
  });
});

describe("passwords", () => {
  it("hashes with scrypt and verifies", async () => {
    const hash = await hashPassword("correct horse 42 battery");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("correct horse 42 battery", hash)).toBe(true);
    expect(await verifyPassword("wrong horse 42 battery", hash)).toBe(false);
  });
  it("enforces the password policy", () => {
    expect(passwordProblems("short1")).not.toHaveLength(0);
    expect(passwordProblems("onlylettersheremany")).not.toHaveLength(0);
    expect(passwordProblems("registrar2026secure", "registrar@geu.ac.in")).not.toHaveLength(0);
    expect(passwordProblems("Blue-River-7-Lantern")).toHaveLength(0);
  });
});

describe("TOTP", () => {
  it("accepts the current code once and rejects replays", () => {
    const secret = generateTotpSecret();
    const code = totpCodeForTesting(secret);
    const step = verifyTotp(secret, code, null);
    expect(step).toBe(currentStep());
    expect(verifyTotp(secret, code, step)).toBeNull();
    expect(verifyTotp(secret, "000000", null) === null || totpCodeForTesting(secret) === "000000").toBe(true);
  });
});

describe("placeholders", () => {
  it("resolves fields, system values and formatters", () => {
    const out = resolvePlaceholders("{{studentName|upper}} — {{document.issueDate|date}} — {{missing}}!", {
      fields: { studentName: "Aarav Sharma" },
      system: { "document.issueDate": "2026-06-30" },
    });
    expect(out).toBe("AARAV SHARMA — 30 June 2026 — !");
  });
  it("maps text to the PDF standard-font encoding", () => {
    expect(toWinAnsi("₹ 500 – “ok” − नमस्ते")).toBe("Rs. 500 – “ok” - ??????");
  });
});

describe("CSV issuance", () => {
  const definition = withCoreFields(TEMPLATE_PRESETS.find((p) => p.id === "semester-marksheet")!.build());

  it("groups long-format rows into one record per student", () => {
    const csv = [
      "enrollmentNo,Student name,program,semester,examSession,subject.code,subject.name,subject.grade,Extra",
      "ge21cs0045,Aarav Sharma,B.Tech,V,Dec 2025,CS301,Algorithms,A,x",
      "GE21CS0045,,,,,CS302,Operating Systems,B+,x",
      "GE21CS0046,Diya Rawat,B.Tech,V,Dec 2025,CS301,Algorithms,O,x",
    ].join("\n");
    const res = parseIssuanceCsv(csv, definition);
    expect(res.errors).toEqual([]);
    expect(res.records).toHaveLength(2);
    expect(res.records[0]!.fields.studentName).toBe("Aarav Sharma");
    expect(res.records[0]!.subjects).toHaveLength(2);
    expect(res.ignoredColumns).toEqual(["Extra"]);
  });

  it("reports missing required values and conflicts with row numbers", () => {
    const csv = ["enrollmentNo,studentName,program,semester,examSession", "A1,One,B.Tech,V,", "A1,Other,B.Tech,V,Dec", ",Nobody,B.Tech,V,Dec"].join("\n");
    const res = parseIssuanceCsv(csv, definition);
    const messages = res.errors.map((e) => `${e.row}:${e.message}`);
    expect(messages.some((m) => m.startsWith("3:") && m.includes("differs"))).toBe(true);
    expect(messages.some((m) => m.startsWith("4:") && m.includes("empty"))).toBe(true);
  });

  it("produces a sample file the parser accepts", () => {
    const res = parseIssuanceCsv(sampleIssuanceCsv(definition), definition);
    expect(res.errors).toEqual([]);
    expect(res.records).toHaveLength(1);
  });

  it("neutralises spreadsheet formulas in exports", () => {
    expect(toCsv(["a"], [["=HYPERLINK(1)"], ['say "hi"']])).toBe('﻿a\r\n\'=HYPERLINK(1)\r\n"say ""hi"""\r\n');
  });
});

describe("PDF rendering", () => {
  it("renders every preset to a valid one-page PDF", async () => {
    for (const preset of TEMPLATE_PRESETS) {
      const definition = templateDefinitionSchema.parse(preset.build());
      const bytes = await renderTemplatePdf({
        definition,
        fields: Object.fromEntries(definition.fields.map((f) => [f.key, f.sample || "Sample ñ ₹"])),
        subjects: [{ code: "CS301", name: "A very long course title that will need truncating inside its column", credits: "4", maxMarks: "100", marksObtained: "86", grade: "A" }],
        system: { "institution.name": "Graphic Era (Deemed to be University)", "document.id": "GEU-DEG-TEST-TEST-TEST-TEST" },
        qrText: "https://verify.example/v/GEU-DEG-TEST",
        assets: new Map(),
        watermark: "SPECIMEN",
        info: { title: "t", subject: "s", author: "a", keywords: ["k"], createdAt: new Date("2026-01-01") },
      });
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(1);
      expect(bytes.length).toBeGreaterThan(1000);
    }
  });

  it("renders QR label sheets across pages", async () => {
    const items = Array.from({ length: 25 }, (_, i) => ({
      id: `GEU-MKS-AAAA-BBBB-CCCC-${String(i).padStart(4, "0")}`,
      studentName: `Student ${i}`,
      enrollmentNo: `GE21CS${i}`,
      kindLabel: "Marksheet",
      url: `https://verify.example/v/${i}`,
    }));
    const doc = await PDFDocument.load(await renderLabelSheet(items, "Graphic Era"));
    expect(doc.getPageCount()).toBe(2);
  });
});
