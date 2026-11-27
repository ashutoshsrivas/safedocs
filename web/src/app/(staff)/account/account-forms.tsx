"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { Panel, PanelHeader } from "@/components/ui/primitives";
import { api, errorMessage } from "@/lib/client/api";

export function ChangePasswordForm({ required }: { required: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mismatch = confirm.length > 0 && confirm !== next;

  return (
    <Panel>
      <PanelHeader
        title={required ? "Set your own password" : "Password"}
        description="At least 12 characters, mixing letters and numbers. Changing it signs you out everywhere else."
      />
      <form
        className="grid gap-4 px-5 py-4 sm:max-w-md"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api("/api/account/password", { json: { currentPassword: current, newPassword: next } });
            toast.success("Password changed.");
            setCurrent("");
            setNext("");
            setConfirm("");
            router.refresh();
          } catch (err) {
            setError(errorMessage(err));
          }
          setBusy(false);
        }}
      >
        <Field label={required ? "Temporary password" : "Current password"}>
          {(id) => <Input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
        </Field>
        <Field label="New password">
          {(id) => <Input id={id} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
        </Field>
        <Field label="Confirm new password" error={mismatch ? "The passwords do not match." : error}>
          {(id, describedBy) => (
            <Input
              id={id}
              type="password"
              autoComplete="new-password"
              aria-describedby={describedBy}
              aria-invalid={mismatch || Boolean(error)}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          )}
        </Field>
        <div>
          <Button type="submit" loading={busy} disabled={!current || next.length < 12 || mismatch || !confirm}>
            Change password
          </Button>
        </div>
      </form>
    </Panel>
  );
}

export function TwoFactorSection({ enabled, required }: { enabled: boolean; required: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; qrSvg: string } | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(json: Record<string, string>, after: () => void) {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ secret?: string; qrSvg?: string }>("/api/account/mfa", { json });
      if (res.secret && res.qrSvg) setSetup({ secret: res.secret, qrSvg: res.qrSvg });
      after();
    } catch (err) {
      setError(errorMessage(err));
    }
    setBusy(false);
  }

  return (
    <Panel>
      <PanelHeader
        title="Two-factor sign-in"
        description={
          required
            ? "Your role requires a code from an authenticator app at every sign-in."
            : "Ask for a code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy) at every sign-in."
        }
        actions={enabled ? <span className="inline-flex items-center gap-1 text-[0.8125rem] font-medium text-seal-700"><ShieldCheck className="size-4" /> On</span> : null}
      />
      <div className="px-5 py-4">
        {enabled ? (
          required ? (
            <p className="text-[0.8125rem] text-muted">Two-factor sign-in is required for your role and cannot be turned off.</p>
          ) : (
            <form
              className="flex flex-col gap-3 sm:max-w-md sm:flex-row sm:items-end"
              onSubmit={(e) => {
                e.preventDefault();
                void run({ action: "disable", password }, () => {
                  toast.success("Two-factor sign-in turned off.");
                  setPassword("");
                  router.refresh();
                });
              }}
            >
              <Field label="Password to confirm" error={error} className="flex-1">
                {(id) => <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} />}
              </Field>
              <Button type="submit" variant="secondary" loading={busy} disabled={!password}>
                Turn off
              </Button>
            </form>
          )
        ) : setup ? (
          <div className="grid gap-6 sm:grid-cols-[11rem_1fr]">
            <div
              className="size-44 rounded-md border border-line bg-white p-2 [&_svg]:h-full [&_svg]:w-full"
              // QR SVG is generated server-side by the qrcode library from our own otpauth URI.
              dangerouslySetInnerHTML={{ __html: setup.qrSvg }}
            />
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run({ action: "confirm", code }, () => {
                  toast.success("Two-factor sign-in is on.");
                  setSetup(null);
                  setCode("");
                  router.refresh();
                });
              }}
            >
              <p className="text-[0.8125rem] text-muted">
                Scan the code with your authenticator app, or enter this key by hand:
              </p>
              <code className="block rounded bg-canvas px-2 py-1.5 font-mono text-xs break-all">{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
              <Field label="Code from the app" error={error}>
                {(id, describedBy) => (
                  <Input
                    id={id}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    aria-describedby={describedBy}
                    maxLength={7}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
                    className="max-w-40 font-mono tracking-widest"
                  />
                )}
              </Field>
              <Button type="submit" loading={busy} disabled={code.replace(/\s/g, "").length !== 6}>
                Turn on
              </Button>
            </form>
          </div>
        ) : (
          <div>
            {error ? <p className="mb-3 text-[0.8125rem] text-void-600">{error}</p> : null}
            <Button onClick={() => void run({ action: "begin" }, () => undefined)} loading={busy}>
              Set up two-factor sign-in
            </Button>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function SessionsSection() {
  const [busy, setBusy] = useState(false);
  return (
    <Panel>
      <PanelHeader
        title="Other sessions"
        description="Signed in on a shared or lost computer? Sign out everywhere except this browser."
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api("/api/account/sessions", { method: "DELETE" });
                toast.success("Signed out of all other sessions.");
              } catch (err) {
                toast.error(errorMessage(err));
              }
              setBusy(false);
            }}
          >
            Sign out other sessions
          </Button>
        }
      />
    </Panel>
  );
}
