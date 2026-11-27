import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandMark } from "@/components/brand";
import { getAuth } from "@/server/auth/session";
import { env } from "@/server/env";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [{ next }, auth] = await Promise.all([searchParams, getAuth()]);
  if (auth?.secure) redirect("/dashboard");
  const config = env();

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_28rem]">
      <section className="relative hidden overflow-hidden bg-ink-900 text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10 text-white" />
          <div>
            <p className="font-semibold">SafeDocs</p>
            <p className="text-[0.8125rem] text-ink-200">{config.INSTITUTION_NAME}</p>
          </div>
        </div>
        <div className="max-w-md">
          <p className="font-serif text-[2rem] leading-tight">The university&apos;s register of marksheets and degrees.</p>
          <p className="mt-4 text-[0.9375rem] leading-relaxed text-ink-200">
            Design templates, issue documents in bulk, register scanned originals and revoke records. Every action is written to
            the blockchain and the audit log.
          </p>
        </div>
        <p className="text-xs text-ink-300">Authorised staff only. Sign-ins are recorded.</p>
        <svg className="pointer-events-none absolute -right-40 -bottom-40 size-[34rem] text-gold opacity-20" viewBox="0 0 200 200" aria-hidden>
          {Array.from({ length: 36 }, (_, i) => (
            <ellipse key={i} cx="100" cy="100" rx="96" ry="34" fill="none" stroke="currentColor" strokeWidth="0.35" transform={`rotate(${i * 5} 100 100)`} />
          ))}
        </svg>
      </section>

      <section className="flex flex-col justify-center bg-surface px-6 py-12 sm:px-10">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2.5 lg:hidden">
            <BrandMark className="size-8 text-ink-800" />
            <span className="font-semibold text-ink-900">SafeDocs</span>
          </div>
          <h1 className="text-xl font-semibold text-ink-900">Sign in</h1>
          <p className="mt-1 mb-6 text-[0.8125rem] text-muted">Use the account the registry administrator created for you.</p>
          <LoginForm next={next ?? null} />
          <p className="mt-8 border-t border-line pt-5 text-[0.8125rem] text-muted">
            Checking a certificate?{" "}
            <Link href="/" className="font-medium text-ink-700 hover:underline">
              Verify a document
            </Link>{" "}
            without signing in.
          </p>
        </div>
      </section>
    </div>
  );
}
