import { cn } from "@/lib/utils";

export type SealState = "VALID" | "REVOKED" | "NOT_FOUND" | "PENDING" | "TAMPERED" | "UNAVAILABLE" | "IDLE";

/** Spirograph (hypotrochoid) curve — the guilloche line work used on certificates and banknotes. */
function guilloche(R: number, r: number, d: number, scale: number, rotate = 0): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const turns = r / gcd(R, r);
  const steps = 720 * turns;
  const k = (R - r) / r;
  const rot = (rotate * Math.PI) / 180;
  let d0 = "";
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2 * turns;
    const x = (R - r) * Math.cos(t) + d * Math.cos(k * t);
    const y = (R - r) * Math.sin(t) - d * Math.sin(k * t);
    const xr = (x * Math.cos(rot) - y * Math.sin(rot)) * scale + 100;
    const yr = (x * Math.sin(rot) + y * Math.cos(rot)) * scale + 100;
    d0 += `${i === 0 ? "M" : "L"}${xr.toFixed(2)} ${yr.toFixed(2)}`;
  }
  return d0;
}

const ROSETTE_A = guilloche(100, 28, 30, 0.52);
const ROSETTE_B = guilloche(100, 28, 30, 0.52, 7);
const ROSETTE_C = guilloche(75, 15, 22, 0.62, 3);

const PALETTE: Record<SealState, { ring: string; line: string; core: string }> = {
  VALID: { ring: "var(--color-seal-700)", line: "var(--color-gold)", core: "var(--color-seal-600)" },
  REVOKED: { ring: "var(--color-void-700)", line: "var(--color-void-600)", core: "var(--color-void-600)" },
  TAMPERED: { ring: "var(--color-void-700)", line: "var(--color-void-600)", core: "var(--color-void-600)" },
  NOT_FOUND: { ring: "var(--color-muted)", line: "var(--color-line-strong)", core: "var(--color-muted)" },
  PENDING: { ring: "var(--color-pending-700)", line: "var(--color-pending-600)", core: "var(--color-pending-600)" },
  UNAVAILABLE: { ring: "var(--color-pending-700)", line: "var(--color-pending-600)", core: "var(--color-pending-600)" },
  IDLE: { ring: "var(--color-ink-800)", line: "var(--color-gold)", core: "var(--color-ink-800)" },
};

function Glyph({ state }: { state: SealState }) {
  const common = { fill: "none", stroke: "#fff", strokeWidth: 5, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (state) {
    case "VALID":
      return <path d="M86 101 l10 10 l20 -22" {...common} />;
    case "REVOKED":
    case "TAMPERED":
      return <path d="M88 88 l24 24 M112 88 l-24 24" {...common} />;
    case "NOT_FOUND":
      return <path d="M92 92 a9 9 0 1 1 13 8 c-4 2 -5 4 -5 8 M100 117 v0.5" {...common} />;
    case "PENDING":
    case "UNAVAILABLE":
      return <path d="M100 86 v15 l9 6" {...common} />;
    case "IDLE":
      return <path d="M88 100 h24 M100 88 v24" {...common} strokeWidth={0} />;
  }
}

export function Seal({ state, label, className }: { state: SealState; label: string; className?: string }) {
  const c = PALETTE[state];
  const ringText = `${label.toUpperCase()} ★ BLOCKCHAIN REGISTRY ★ `;
  return (
    <svg viewBox="0 0 200 200" className={cn("seal-reveal", className)} role="img" aria-label={`Verification seal: ${state.toLowerCase().replace("_", " ")}`}>
      <defs>
        <path id="seal-text-path" d="M100 100 m-79 0 a79 79 0 1 1 158 0 a79 79 0 1 1 -158 0" />
      </defs>
      <circle cx="100" cy="100" r="97" fill="#fff" stroke={c.ring} strokeWidth="2" />
      <circle cx="100" cy="100" r="91" fill="none" stroke={c.ring} strokeWidth="0.75" />
      <circle cx="100" cy="100" r="68" fill="none" stroke={c.ring} strokeWidth="0.75" />
      <text fontSize="9.2" fontWeight="600" letterSpacing="2.1" fill={c.ring} fontFamily="var(--font-plex-sans)">
        <textPath href="#seal-text-path" startOffset="0">
          {ringText}
        </textPath>
      </text>
      <g fill="none" stroke={c.line} strokeWidth="0.45" opacity="0.85">
        <path d={ROSETTE_A} />
        <path d={ROSETTE_B} opacity="0.6" />
        <path d={ROSETTE_C} opacity="0.7" />
      </g>
      {state !== "IDLE" ? (
        <>
          <circle cx="100" cy="100" r="27" fill={c.core} />
          <circle cx="100" cy="100" r="23.5" fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="0.8" />
          <Glyph state={state} />
        </>
      ) : null}
    </svg>
  );
}
