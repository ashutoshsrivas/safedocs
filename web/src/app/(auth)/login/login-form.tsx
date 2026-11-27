"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { api, errorMessage } from "@/lib/client/api";

type LoginResponse = { status: "ok"; mustChangePassword: boolean } | { status: "mfa"; challenge: string };

function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

export function LoginForm({ next }: { next: string | null }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function finish(mustChangePassword: boolean) {
    router.replace(mustChangePassword ? "/account?setup=1" : safeNext(next));
    router.refresh();
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<LoginResponse>("/api/auth/login", { json: { email, password } });
      if (res.status === "mfa") {
        setChallenge(res.challenge);
        setBusy(false);
        return;
      }
      finish(res.mustChangePassword);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ mustChangePassword: boolean }>("/api/auth/mfa", { json: { challenge, code } });
      finish(res.mustChangePassword);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (challenge) {
    return (
      <form onSubmit={submitCode} className="space-y-4" noValidate>
        <p className="text-[0.8125rem] text-muted">Enter the 6-digit code from your authenticator app.</p>
        <Field label="Authentication code" error={error}>
          {(id, describedBy) => (
            <Input
              id={id}
              aria-describedby={describedBy}
              aria-invalid={Boolean(error)}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={7}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))}
              className="h-11 text-center font-mono text-lg tracking-[0.4em]"
            />
          )}
        </Field>
        <Button type="submit" className="w-full" loading={busy} disabled={code.replace(/\s/g, "").length !== 6}>
          Verify and sign in
        </Button>
        <button
          type="button"
          className="w-full text-center text-[0.8125rem] text-muted hover:text-ink-800"
          onClick={() => {
            setChallenge(null);
            setCode("");
            setError(null);
          }}
        >
          Use a different account
        </button>
      </form>
    );
  }

  return (
    <form onSubmit={submitPassword} className="space-y-4" noValidate>
      <Field label="Email">
        {(id) => (
          <Input id={id} type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
        )}
      </Field>
      <Field label="Password" error={error}>
        {(id, describedBy) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            required
            aria-describedby={describedBy}
            aria-invalid={Boolean(error)}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
      </Field>
      <Button type="submit" className="w-full" loading={busy} disabled={!email || !password}>
        Sign in
      </Button>
    </form>
  );
}
