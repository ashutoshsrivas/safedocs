import type { DocumentKind } from "@/lib/constants";
import type {
  ImageElement,
  LineElement,
  QrElement,
  RectElement,
  TableElement,
  TemplateDefinition,
  TemplateElement,
  TextElement,
} from "./schema";

export function newElementId(): string {
  return `el_${Math.random().toString(36).slice(2, 10)}`;
}

const INK = "#14284B";
const GOLD = "#A87A1F";
const MUTED = "#5B6678";

type Geo = { x: number; y: number; w: number; h: number };

function text(geo: Geo, content: string, opts: Partial<TextElement> = {}): TextElement {
  return {
    id: newElementId(),
    type: "text",
    ...geo,
    rotation: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    content,
    fontFamily: "Helvetica",
    fontSize: 11,
    bold: false,
    italic: false,
    color: "#172033",
    align: "left",
    verticalAlign: "top",
    lineHeight: 1.25,
    uppercase: false,
    autoShrink: false,
    ...opts,
  };
}

function rect(geo: Geo, opts: Partial<RectElement> = {}): RectElement {
  return {
    id: newElementId(),
    type: "rect",
    ...geo,
    rotation: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    fill: null,
    stroke: INK,
    strokeWidth: 1,
    ...opts,
  };
}

function line(geo: Geo, opts: Partial<LineElement> = {}): LineElement {
  return {
    id: newElementId(),
    type: "line",
    ...geo,
    rotation: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    color: "#172033",
    thickness: 0.8,
    style: "solid",
    ...opts,
  };
}

function image(geo: Geo, name: string): ImageElement {
  return {
    id: newElementId(),
    type: "image",
    name,
    ...geo,
    rotation: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    assetId: null,
    fit: "contain",
  };
}

function qr(geo: Geo): QrElement {
  return {
    id: newElementId(),
    type: "qr",
    name: "Verification QR",
    ...geo,
    rotation: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    foreground: "#000000",
    background: "#FFFFFF",
    margin: 1,
    errorCorrection: "M",
  };
}

export function createElement(type: TemplateElement["type"], at: { x: number; y: number }): TemplateElement {
  switch (type) {
    case "text":
      return text({ ...at, w: 80, h: 8 }, "New text");
    case "image":
      return image({ ...at, w: 30, h: 20 }, "Image");
    case "qr":
      return qr({ ...at, w: 25, h: 25 });
    case "rect":
      return rect({ ...at, w: 50, h: 30 });
    case "ellipse":
      return { ...rect({ ...at, w: 30, h: 30 }), type: "ellipse" };
    case "line":
      return line({ ...at, w: 60, h: 1 });
    case "table":
      return marksTable({ ...at, w: 160, h: 80 });
  }
}

function marksTable(geo: Geo): TableElement {
  return {
    id: newElementId(),
    type: "table",
    name: "Marks table",
    ...geo,
    rotation: 0,
    opacity: 1,
    locked: false,
    hidden: false,
    columns: [
      { key: "#", header: "S. No.", width: 0.6, align: "center" },
      { key: "code", header: "Course code", width: 1.3, align: "left" },
      { key: "name", header: "Course title", width: 4, align: "left" },
      { key: "credits", header: "Credits", width: 0.9, align: "center" },
      { key: "maxMarks", header: "Max", width: 0.8, align: "center" },
      { key: "marksObtained", header: "Obtained", width: 1, align: "center" },
      { key: "grade", header: "Grade", width: 0.8, align: "center" },
    ],
    fontFamily: "Helvetica",
    fontSize: 8.5,
    color: "#172033",
    headerBold: true,
    headerFill: "#E6ECF5",
    headerColor: INK,
    borderColor: "#7C8799",
    borderWidth: 0.5,
    rowHeight: 7,
    zebraFill: null,
  };
}

const SUBJECT_FIELDS: TemplateDefinition["subjectFields"] = [
  { key: "code", label: "Course code", sample: "CS301" },
  { key: "name", label: "Course title", sample: "Design and Analysis of Algorithms" },
  { key: "credits", label: "Credits", sample: "4" },
  { key: "maxMarks", label: "Maximum marks", sample: "100" },
  { key: "marksObtained", label: "Marks obtained", sample: "86" },
  { key: "grade", label: "Grade", sample: "A" },
];

function classicDegree(): TemplateDefinition {
  const serif = { fontFamily: "Times" as const, align: "center" as const };
  return {
    schemaVersion: 1,
    page: { size: "A4", orientation: "landscape", background: "#FFFFFF", backgroundAssetId: null },
    fields: [
      { key: "studentName", label: "Student name", required: true, sample: "Aarav Sharma" },
      { key: "enrollmentNo", label: "Enrollment number", required: true, sample: "GE21CS0045" },
      { key: "program", label: "Degree / programme", required: true, sample: "Bachelor of Technology" },
      { key: "specialization", label: "Specialisation", required: false, sample: "Computer Science and Engineering" },
      { key: "division", label: "Division / class", required: false, sample: "First Division with Distinction" },
      { key: "examSession", label: "Examination session", required: false, sample: "May 2025" },
    ],
    subjectFields: [],
    elements: [
      rect({ x: 8, y: 8, w: 281, h: 194 }, { name: "Outer border", strokeWidth: 2.5 }),
      rect({ x: 11.5, y: 11.5, w: 274, h: 187 }, { name: "Inner border", stroke: GOLD, strokeWidth: 0.8 }),
      image({ x: 136, y: 18, w: 25, h: 25 }, "University logo"),
      text({ x: 30, y: 45, w: 237, h: 12 }, "{{institution.name}}", { ...serif, fontSize: 24, bold: true, color: INK }),
      text({ x: 30, y: 58, w: 237, h: 6 }, "{{institution.address}}", { ...serif, fontSize: 11, color: MUTED }),
      text({ x: 30, y: 74, w: 237, h: 8 }, "This is to certify that", { ...serif, fontSize: 14, italic: true }),
      text({ x: 30, y: 84, w: 237, h: 14 }, "{{studentName}}", {
        ...serif,
        fontSize: 28,
        bold: true,
        italic: true,
        color: INK,
        autoShrink: true,
      }),
      text({ x: 30, y: 99, w: 237, h: 6 }, "Enrollment number {{enrollmentNo}}", { ...serif, fontSize: 11, color: MUTED }),
      text(
        { x: 30, y: 110, w: 237, h: 8 },
        "having fulfilled all the requirements has been admitted to the degree of",
        { ...serif, fontSize: 13, italic: true },
      ),
      text({ x: 30, y: 120, w: 237, h: 12 }, "{{program}}", {
        ...serif,
        fontSize: 22,
        bold: true,
        color: INK,
        autoShrink: true,
      }),
      text({ x: 30, y: 133, w: 237, h: 8 }, "{{specialization}}", { ...serif, fontSize: 14 }),
      text({ x: 30, y: 143, w: 237, h: 8 }, "with {{division}} in the examination held in {{examSession}}", {
        ...serif,
        fontSize: 12.5,
        italic: true,
      }),
      qr({ x: 20, y: 160, w: 26, h: 26 }),
      text({ x: 12, y: 187.5, w: 42, h: 4 }, "{{document.id}}", { fontFamily: "Courier", fontSize: 6.5, align: "center" }),
      text({ x: 55, y: 178, w: 70, h: 6 }, "Date: {{document.issueDate}}", { fontFamily: "Times", fontSize: 11 }),
      image({ x: 150, y: 162, w: 35, h: 14 }, "Registrar signature"),
      line({ x: 140, y: 178, w: 55, h: 0.6 }),
      text({ x: 140, y: 180, w: 55, h: 6 }, "Registrar", { ...serif, fontSize: 11 }),
      image({ x: 225, y: 162, w: 35, h: 14 }, "Vice-Chancellor signature"),
      line({ x: 215, y: 178, w: 55, h: 0.6 }),
      text({ x: 215, y: 180, w: 55, h: 6 }, "Vice-Chancellor", { ...serif, fontSize: 11 }),
    ],
  };
}

function modernDegree(): TemplateDefinition {
  return {
    schemaVersion: 1,
    page: { size: "A4", orientation: "portrait", background: "#FFFFFF", backgroundAssetId: null },
    fields: [
      { key: "studentName", label: "Student name", required: true, sample: "Diya Rawat" },
      { key: "enrollmentNo", label: "Enrollment number", required: true, sample: "GE20ME0117" },
      { key: "program", label: "Degree / programme", required: true, sample: "Master of Business Administration" },
      { key: "specialization", label: "Specialisation", required: false, sample: "Finance and Marketing" },
      { key: "division", label: "Division / class", required: false, sample: "First Division" },
      { key: "cgpa", label: "CGPA", required: false, sample: "8.72" },
    ],
    subjectFields: [],
    elements: [
      rect({ x: 0, y: 0, w: 14, h: 297 }, { name: "Side band", fill: INK, stroke: null, strokeWidth: 0 }),
      rect({ x: 14, y: 0, w: 1.2, h: 297 }, { name: "Gold rule", fill: GOLD, stroke: null, strokeWidth: 0 }),
      image({ x: 28, y: 24, w: 22, h: 22 }, "University logo"),
      qr({ x: 162, y: 22, w: 28, h: 28 }),
      text({ x: 150, y: 51, w: 52, h: 4 }, "{{document.id}}", { fontFamily: "Courier", fontSize: 6, align: "center" }),
      text({ x: 28, y: 52, w: 120, h: 10 }, "{{institution.name}}", { fontSize: 16, bold: true, color: INK }),
      text({ x: 28, y: 62, w: 120, h: 6 }, "{{institution.address}}", { fontSize: 10, color: MUTED }),
      text({ x: 28, y: 92, w: 160, h: 16 }, "Certificate of Degree", { fontFamily: "Times", fontSize: 32, color: INK }),
      text({ x: 28, y: 120, w: 160, h: 6 }, "Awarded to", { fontSize: 11, color: MUTED }),
      text({ x: 28, y: 127, w: 160, h: 14 }, "{{studentName}}", {
        fontFamily: "Times",
        fontSize: 28,
        bold: true,
        autoShrink: true,
      }),
      text({ x: 28, y: 142, w: 160, h: 6 }, "Enrollment number {{enrollmentNo}}", { fontSize: 10, color: MUTED }),
      text({ x: 28, y: 160, w: 160, h: 6 }, "for successfully completing the programme", { fontSize: 11, color: MUTED }),
      text({ x: 28, y: 167, w: 160, h: 11 }, "{{program}}", {
        fontFamily: "Times",
        fontSize: 21,
        bold: true,
        color: INK,
        autoShrink: true,
      }),
      text({ x: 28, y: 179, w: 160, h: 7 }, "{{specialization}}", { fontSize: 12 }),
      text({ x: 28, y: 192, w: 160, h: 6 }, "Graduated with {{division}}, CGPA {{cgpa}}", { fontSize: 11 }),
      text({ x: 28, y: 202, w: 160, h: 6 }, "Conferred on {{document.issueDate}}", { fontSize: 11 }),
      image({ x: 33, y: 240, w: 40, h: 14 }, "Controller signature"),
      line({ x: 28, y: 256, w: 60, h: 0.6 }),
      text({ x: 28, y: 258, w: 60, h: 5 }, "Controller of Examinations", { fontSize: 9.5, color: MUTED }),
      image({ x: 125, y: 240, w: 40, h: 14 }, "Vice-Chancellor signature"),
      line({ x: 120, y: 256, w: 60, h: 0.6 }),
      text({ x: 120, y: 258, w: 60, h: 5 }, "Vice-Chancellor", { fontSize: 9.5, color: MUTED }),
      text({ x: 28, y: 281, w: 170, h: 5 }, "Verify this certificate at {{document.verifyUrl}}", {
        fontSize: 7.5,
        color: MUTED,
      }),
    ],
  };
}

function semesterMarksheet(): TemplateDefinition {
  const label = { fontSize: 8.5, bold: true, color: MUTED };
  const value = { fontSize: 9.5 };
  return {
    schemaVersion: 1,
    page: { size: "A4", orientation: "portrait", background: "#FFFFFF", backgroundAssetId: null },
    fields: [
      { key: "studentName", label: "Student name", required: true, sample: "Aarav Sharma" },
      { key: "enrollmentNo", label: "Enrollment number", required: true, sample: "GE21CS0045" },
      { key: "program", label: "Programme", required: true, sample: "B.Tech" },
      { key: "specialization", label: "Branch", required: false, sample: "Computer Science and Engineering" },
      { key: "semester", label: "Semester", required: true, sample: "V" },
      { key: "examSession", label: "Examination session", required: true, sample: "December 2025" },
      { key: "sgpa", label: "SGPA", required: false, sample: "8.45" },
      { key: "cgpa", label: "CGPA", required: false, sample: "8.31" },
      { key: "result", label: "Result", required: false, sample: "Pass" },
    ],
    subjectFields: SUBJECT_FIELDS,
    elements: [
      rect({ x: 8, y: 8, w: 194, h: 281 }, { name: "Page border", strokeWidth: 1.2 }),
      image({ x: 14, y: 13, w: 20, h: 20 }, "University logo"),
      text({ x: 38, y: 14, w: 134, h: 9 }, "{{institution.name}}", {
        fontFamily: "Times",
        fontSize: 16,
        bold: true,
        color: INK,
        align: "center",
        autoShrink: true,
      }),
      text({ x: 38, y: 23, w: 134, h: 5 }, "{{institution.address}}", {
        fontFamily: "Times",
        fontSize: 9.5,
        color: MUTED,
        align: "center",
      }),
      text({ x: 38, y: 30, w: 134, h: 7 }, "Statement of Grades", { fontSize: 12, bold: true, align: "center" }),
      qr({ x: 177, y: 12, w: 21, h: 21 }),
      line({ x: 14, y: 40, w: 182, h: 0.6 }, { color: INK }),
      text({ x: 14, y: 45, w: 30, h: 5 }, "Name", label),
      text({ x: 44, y: 45, w: 72, h: 5 }, "{{studentName}}", { ...value, bold: true }),
      text({ x: 120, y: 45, w: 30, h: 5 }, "Enrollment no.", label),
      text({ x: 150, y: 45, w: 46, h: 5 }, "{{enrollmentNo}}", value),
      text({ x: 14, y: 51, w: 30, h: 5 }, "Programme", label),
      text({ x: 44, y: 51, w: 72, h: 5 }, "{{program}}", value),
      text({ x: 120, y: 51, w: 30, h: 5 }, "Semester", label),
      text({ x: 150, y: 51, w: 46, h: 5 }, "{{semester}}", value),
      text({ x: 14, y: 57, w: 30, h: 5 }, "Branch", label),
      text({ x: 44, y: 57, w: 72, h: 5 }, "{{specialization}}", value),
      text({ x: 120, y: 57, w: 30, h: 5 }, "Session", label),
      text({ x: 150, y: 57, w: 46, h: 5 }, "{{examSession}}", value),
      marksTable({ x: 14, y: 66, w: 182, h: 150 }),
      text({ x: 14, y: 222, w: 55, h: 6 }, "SGPA  {{sgpa}}", { fontSize: 10, bold: true }),
      text({ x: 74, y: 222, w: 55, h: 6 }, "CGPA  {{cgpa}}", { fontSize: 10, bold: true }),
      text({ x: 134, y: 222, w: 62, h: 6 }, "Result  {{result}}", { fontSize: 10, bold: true, align: "right" }),
      text({ x: 14, y: 240, w: 90, h: 5 }, "Date of issue: {{document.issueDate}}", { fontSize: 9 }),
      image({ x: 150, y: 247, w: 36, h: 13 }, "Controller signature"),
      line({ x: 140, y: 262, w: 56, h: 0.6 }),
      text({ x: 140, y: 264, w: 56, h: 5 }, "Controller of Examinations", { fontSize: 9, align: "center" }),
      text(
        { x: 14, y: 280, w: 182, h: 4 },
        "Document {{document.id}}. Scan the QR code or open {{document.verifyUrl}} to verify.",
        { fontSize: 6.5, color: MUTED, align: "center" },
      ),
    ],
  };
}

function blank(orientation: "portrait" | "landscape"): TemplateDefinition {
  const width = orientation === "portrait" ? 210 : 297;
  const height = orientation === "portrait" ? 297 : 210;
  return {
    schemaVersion: 1,
    page: { size: "A4", orientation, background: "#FFFFFF", backgroundAssetId: null },
    fields: [
      { key: "studentName", label: "Student name", required: true, sample: "Aarav Sharma" },
      { key: "enrollmentNo", label: "Enrollment number", required: true, sample: "GE21CS0045" },
    ],
    subjectFields: [],
    elements: [
      qr({ x: width - 38, y: height - 40, w: 24, h: 24 }),
      text({ x: width - 50, y: height - 15, w: 48, h: 4 }, "{{document.id}}", {
        fontFamily: "Courier",
        fontSize: 6,
        align: "center",
      }),
    ],
  };
}

export type TemplatePreset = {
  id: string;
  name: string;
  description: string;
  kind: DocumentKind;
  build: () => TemplateDefinition;
};

export const TEMPLATE_PRESETS: TemplatePreset[] = [
  {
    id: "classic-degree",
    name: "Classic degree",
    description: "Landscape, double border, serif type, two signatures.",
    kind: "DEGREE",
    build: classicDegree,
  },
  {
    id: "modern-degree",
    name: "Modern degree",
    description: "Portrait, ink side band, left-aligned layout.",
    kind: "DEGREE",
    build: modernDegree,
  },
  {
    id: "semester-marksheet",
    name: "Semester marksheet",
    description: "Student details, course-wise marks table, SGPA and CGPA.",
    kind: "MARKSHEET",
    build: semesterMarksheet,
  },
  {
    id: "blank-portrait",
    name: "Blank portrait",
    description: "Start from an empty A4 page, or place fields over your own artwork.",
    kind: "CERTIFICATE",
    build: () => blank("portrait"),
  },
  {
    id: "blank-landscape",
    name: "Blank landscape",
    description: "Empty A4 landscape page with a verification QR.",
    kind: "CERTIFICATE",
    build: () => blank("landscape"),
  },
];
