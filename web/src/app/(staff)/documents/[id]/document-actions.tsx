"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RotateCcw, ShieldX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/client";
import { Field, Textarea } from "@/components/ui/form";
import { api, errorMessage } from "@/lib/client/api";

export function RevokeButton({ id, studentName }: { id: string; studentName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>
        <ShieldX className="size-4" aria-hidden /> Revoke
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Revoke this document"
        description={`Anyone who verifies ${id} will be told it was revoked. The revocation is written to the blockchain and cannot be undone.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={reason.trim().length < 3 || confirm.trim().toUpperCase() !== id}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  await api(`/api/documents/${id}`, { json: { action: "revoke", reason: reason.trim() } });
                  toast.success("Document revoked.");
                  setOpen(false);
                  router.refresh();
                } catch (err) {
                  setError(errorMessage(err));
                }
                setBusy(false);
              }}
            >
              Revoke permanently
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Reason" hint="Shown publicly on the verification page, e.g. Re-evaluation: corrected marksheet issued as GEU-MKS-…" error={error}>
            {(fid, d) => <Textarea id={fid} aria-describedby={d} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} />}
          </Field>
          <Field label={`Type the document ID to confirm (${studentName})`}>
            {(fid) => (
              <input
                id={fid}
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={id}
                className="h-9.5 w-full rounded-md border border-line-strong px-3 font-mono text-sm uppercase focus:border-void-600 focus:outline-none"
              />
            )}
          </Field>
        </div>
      </Dialog>
    </>
  );
}

export function RetryButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="secondary"
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api(`/api/documents/${id}`, { json: { action: "retry" } });
          toast.success("Queued again.");
          router.refresh();
        } catch (err) {
          toast.error(errorMessage(err));
        }
        setBusy(false);
      }}
    >
      <RotateCcw className="size-4" aria-hidden /> Retry
    </Button>
  );
}
