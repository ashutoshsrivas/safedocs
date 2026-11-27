"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { FileSearch, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, errorMessage, sha256File } from "@/lib/client/api";
import { cn } from "@/lib/utils";

type HashResult = { matched: boolean; outcome: { documentId: string } | null };

export function VerifyForm({ prefix }: { prefix: string }) {
  const router = useRouter();
  const [id, setId] = useState("");
  const [busy, setBusy] = useState<"id" | "file" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  function submitId(e: React.FormEvent) {
    e.preventDefault();
    const clean = id.trim().toUpperCase().replace(/\s+/g, "");
    if (!/^[A-Z0-9][A-Z0-9-]{5,63}$/.test(clean)) {
      setMessage(`Enter the document ID printed under the QR code, for example ${prefix}-DEG-7K3M-9Q2X-H4PZ-R7TA.`);
      return;
    }
    setBusy("id");
    router.push(`/verify/${encodeURIComponent(clean)}`);
  }

  async function checkFile(file: File | undefined) {
    if (!file) return;
    setMessage(null);
    if (file.size > 50 * 1024 * 1024) {
      setMessage("That file is larger than 50 MB. Choose the PDF you received.");
      return;
    }
    setBusy("file");
    try {
      const fileHash = await sha256File(file);
      const res = await api<HashResult>("/api/verify/hash", { json: { fileHash } });
      if (res.matched && res.outcome) {
        router.push(`/verify/${encodeURIComponent(res.outcome.documentId)}?file=match`);
        return;
      }
      setMessage(
        "This exact file is not registered. It may have been edited, re-saved or re-scanned. Use the document ID or QR code instead.",
      );
    } catch (err) {
      setMessage(errorMessage(err));
    }
    setBusy(null);
  }

  return (
    <div className="rounded-lg border border-line bg-surface p-5 sm:p-6">
      <form onSubmit={submitId} className="space-y-2">
        <label htmlFor="doc-id" className="block text-[0.8125rem] font-medium">
          Document ID
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="doc-id"
            value={id}
            onChange={(e) => setId(e.target.value)}
            placeholder={`${prefix}-DEG-XXXX-XXXX-XXXX-XXXX`}
            autoComplete="off"
            spellCheck={false}
            className="h-11 w-full min-w-0 rounded-md border border-line-strong bg-white px-3 font-mono text-sm tracking-wide uppercase placeholder:font-sans placeholder:tracking-normal placeholder:normal-case placeholder:text-faint focus:border-ink-600 focus:ring-2 focus:ring-ink-100 focus:outline-none"
          />
          <Button type="submit" className="h-11 px-5" loading={busy === "id"}>
            <Search className="size-4" aria-hidden />
            Verify
          </Button>
        </div>
      </form>

      <div className="my-5 flex items-center gap-3 text-xs text-faint">
        <span className="h-px flex-1 bg-line" />
        or check the PDF you received
        <span className="h-px flex-1 bg-line" />
      </div>

      <button
        type="button"
        onClick={() => fileInput.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void checkFile(e.dataTransfer.files[0]);
        }}
        className={cn(
          "flex w-full flex-col items-center gap-1.5 rounded-md border border-dashed px-4 py-6 text-center transition-colors",
          dragging ? "border-ink-600 bg-ink-50" : "border-line-strong hover:border-ink-300 hover:bg-ink-50/50",
        )}
      >
        {busy === "file" ? (
          <Loader2 className="size-5 animate-spin text-ink-700" aria-hidden />
        ) : (
          <FileSearch className="size-5 text-ink-700" aria-hidden />
        )}
        <span className="text-[0.8125rem] font-medium text-text">{busy === "file" ? "Checking the file…" : "Drop a PDF here or choose a file"}</span>
        <span className="text-xs text-muted">The file is fingerprinted on your device and is not uploaded.</span>
      </button>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => {
          void checkFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />

      {message ? (
        <p role="alert" className="mt-4 rounded-md border border-pending-100 bg-pending-50 px-3 py-2 text-[0.8125rem] text-pending-700">
          {message}
        </p>
      ) : null}
    </div>
  );
}
