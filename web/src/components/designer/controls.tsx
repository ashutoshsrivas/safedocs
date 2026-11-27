"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";

export const inputCls =
  "h-8 w-full min-w-0 rounded-md border border-line-strong bg-white px-2 text-xs text-text focus:border-ink-600 focus:ring-2 focus:ring-ink-100 focus:outline-none disabled:bg-canvas";

export function Row({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("grid grid-cols-[5.5rem_1fr] items-center gap-2", className)}>
      <span className="text-xs text-muted">{label}</span>
      <div className="min-w-0">{children}</div>
    </label>
  );
}

export function Section({ title, children, actions }: { title: string; children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <section className="border-b border-line px-4 py-3.5">
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-text">{title}</h3>
        {actions}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

/** Number input that commits on blur/Enter so typing "1" on the way to "12" does not jump the element. */
export function NumberInput({
  value,
  onChange,
  step = 0.5,
  min,
  max,
  suffix,
  className,
}: {
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  className?: string;
}) {
  const [text, setText] = useState(String(round(value)));
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setText(String(round(value)));
  }
  function commit() {
    const n = Number(text);
    if (!Number.isFinite(n)) return setText(String(round(value)));
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    if (clamped !== value) onChange(clamped);
    setText(String(round(clamped)));
  }
  return (
    <div className={cn("relative", className)}>
      <input
        className={cn(inputCls, suffix && "pr-7")}
        inputMode="decimal"
        value={text}
        step={step}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = (Number(text) || 0) + (e.key === "ArrowUp" ? step : -step) * (e.shiftKey ? 10 : 1);
            const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
            onChange(round(clamped));
          }
        }}
      />
      {suffix ? <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-faint">{suffix}</span> : null}
    </div>
  );
}

function round(v: number) {
  return Math.round(v * 100) / 100;
}

export function ColorInput({ value, onChange, allowNone, noneLabel = "None" }: { value: string | null; onChange: (v: string | null) => void; allowNone?: boolean; noneLabel?: string }) {
  const [text, setText] = useState(value ?? "");
  const [prev, setPrev] = useState(value);
  if (prev !== value) {
    setPrev(value);
    setText(value ?? "");
  }
  return (
    <div className="flex items-center gap-1.5">
      <input
        type="color"
        aria-label="Pick colour"
        value={value ?? "#ffffff"}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        className="h-8 w-9 shrink-0 cursor-pointer rounded-md border border-line-strong bg-white p-0.5"
        disabled={value === null}
      />
      <input
        className={cn(inputCls, "font-mono uppercase")}
        value={value === null ? "" : text}
        placeholder={value === null ? noneLabel : "#000000"}
        disabled={value === null}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => (/^#[0-9a-fA-F]{6}$/.test(text) ? onChange(text.toUpperCase()) : setText(value ?? ""))}
      />
      {allowNone ? (
        <label className="flex shrink-0 items-center gap-1 text-[11px] text-muted">
          <input type="checkbox" checked={value === null} onChange={(e) => onChange(e.target.checked ? null : "#000000")} className="accent-ink-800" />
          {noneLabel}
        </label>
      ) : null}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: React.ReactNode; title: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="inline-flex rounded-md border border-line-strong bg-white p-0.5" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          aria-label={o.title}
          onClick={() => onChange(o.value)}
          className={cn(
            "inline-flex h-6.5 min-w-7 items-center justify-center rounded px-1.5 text-xs",
            value === o.value ? "bg-ink-800 text-white" : "text-muted hover:bg-ink-50",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-text">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-3.5 accent-ink-800" />
      {label}
    </label>
  );
}
