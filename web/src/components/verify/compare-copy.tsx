"use client";

import { useRef, useState } from "react";
import { CheckCircle2, FileSearch, Loader2, XCircle } from "lucide-react";
import { sha256File } from "@/lib/client/api";
import { cn } from "@/lib/utils";

/** Compare a local file with the on-chain SHA-256 without uploading it. */
export function CompareCopy({ expectedHash, scanned }: { expectedHash: string; scanned: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "busy" | "match" | "mismatch">("idle");
  const [name, setName] = useState("");

  async function check(file: File | undefined) {
    if (!file) return;
    setName(file.name);
    setState("busy");
    const hash = await sha256File(file);
    setState(hash === expectedHash ? "match" : "mismatch");
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void check(e.dataTransfer.files[0]);
        }}
        className="flex w-full items-center gap-3 rounded-md border border-dashed border-line-strong px-4 py-3 text-left hover:border-ink-300 hover:bg-ink-50/50"
      >
        {state === "busy" ? <Loader2 className="size-5 animate-spin text-ink-700" aria-hidden /> : <FileSearch className="size-5 text-ink-700" aria-hidden />}
        <span>
          <span className="block text-[0.8125rem] font-medium">Check the PDF you were given</span>
          <span className="block text-xs text-muted">Drop it here. It is fingerprinted on this device and never uploaded.</span>
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void check(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      {state === "match" || state === "mismatch" ? (
        <div
          role="status"
          className={cn(
            "mt-3 flex items-start gap-2 rounded-md px-3 py-2.5 text-[0.8125rem]",
            state === "match" ? "bg-seal-50 text-seal-800" : "bg-void-50 text-void-700",
          )}
        >
          {state === "match" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden /> : <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />}
          <span>
            <strong className="font-semibold">{name}</strong>{" "}
            {state === "match"
              ? "is byte-for-byte identical to the registered document."
              : scanned
                ? "is not the registered file. A fresh scan or photo always differs, so compare it visually with the archived original instead."
                : "is different from the registered document. It may have been edited. Treat it as unverified."}
          </span>
        </div>
      ) : null}
    </div>
  );
}
