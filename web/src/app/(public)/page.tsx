import { FileCheck2, Fingerprint, Landmark, ShieldCheck, ShieldX } from "lucide-react";
import { DevLedgerBanner, PublicFooter, PublicHeader } from "@/components/verify/public-chrome";
import { Seal } from "@/components/verify/seal";
import { VerifyForm } from "@/components/verify/verify-form";
import { env } from "@/server/env";

const CHECKS = [
  { icon: Landmark, title: "Registered on the blockchain", text: "The document ID exists on the university's Hyperledger Fabric ledger." },
  { icon: ShieldCheck, title: "Issued by the university", text: "The record was signed by the university's own blockchain identity." },
  { icon: Fingerprint, title: "Unaltered", text: "Names, marks and the file itself match the fingerprints written at issue." },
  { icon: ShieldX, title: "Not revoked", text: "Withdrawn or corrected documents are flagged immediately." },
];

export default function HomePage() {
  const config = env();
  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      {config.LEDGER_DRIVER === "dev" ? <DevLedgerBanner /> : null}
      <PublicHeader institution={config.INSTITUTION_NAME} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 sm:px-6">
        <section className="grid items-center gap-10 py-10 sm:py-14 lg:grid-cols-[1.25fr_1fr] lg:gap-14">
          <div>
            <h1 className="font-serif text-[2rem] leading-[1.12] font-medium tracking-tight text-ink-900 sm:text-[2.6rem]">
              Check a {config.INSTITUTION_SHORT_NAME} marksheet or degree in seconds.
            </h1>
            <p className="mt-4 max-w-xl text-[0.9375rem] leading-relaxed text-muted">
              Every document the university issues is registered on a blockchain the moment it is created. Scan its QR code, type
              the document ID, or drop the PDF to confirm it is genuine and has not been changed.
            </p>
            <div className="mt-7 max-w-xl">
              <VerifyForm prefix={config.DOC_ID_PREFIX} />
            </div>
          </div>
          <div className="mx-auto hidden w-full max-w-sm lg:block">
            <Seal state="IDLE" label={config.INSTITUTION_SHORT_NAME} className="w-full drop-shadow-sm" />
          </div>
        </section>

        <section aria-labelledby="checks-heading" className="border-t border-line py-10">
          <h2 id="checks-heading" className="text-[0.9375rem] font-semibold text-ink-900">
            What a verification confirms
          </h2>
          <ul className="mt-5 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {CHECKS.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <Icon className="size-5 text-ink-700" aria-hidden />
                <p className="mt-2 text-[0.8125rem] font-semibold text-text">{title}</p>
                <p className="mt-1 text-[0.8125rem] leading-relaxed text-muted">{text}</p>
              </li>
            ))}
          </ul>
          <p className="mt-8 flex items-start gap-2 text-[0.8125rem] text-muted">
            <FileCheck2 className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
            Verifying is free and needs no account. Results come straight from the ledger, not from a copy of it.
          </p>
        </section>
      </main>
      <PublicFooter institution={config.INSTITUTION_NAME} address={config.INSTITUTION_ADDRESS} />
    </div>
  );
}
