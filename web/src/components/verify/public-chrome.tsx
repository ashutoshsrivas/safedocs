import Link from "next/link";
import { BrandMark } from "@/components/brand";

export function PublicHeader({ institution }: { institution: string }) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5">
          <BrandMark className="size-8 text-ink-800" />
          <span className="leading-tight">
            <span className="block text-[0.9375rem] font-semibold text-ink-900">{institution}</span>
            <span className="block text-xs text-muted">Document verification</span>
          </span>
        </Link>
        <Link href="/login" className="text-[0.8125rem] font-medium text-muted hover:text-ink-800">
          Staff sign in
        </Link>
      </div>
    </header>
  );
}

export function PublicFooter({ institution, address }: { institution: string; address: string }) {
  return (
    <footer className="mt-16 border-t border-line">
      <div className="mx-auto flex max-w-5xl flex-col gap-1 px-4 py-6 text-xs text-muted sm:px-6">
        <p>
          {institution}, {address}
        </p>
        <p>Records are anchored on a permissioned Hyperledger Fabric network operated by the university.</p>
      </div>
    </footer>
  );
}

export function DevLedgerBanner() {
  return (
    <div className="border-b border-pending-100 bg-pending-50 px-4 py-2 text-center text-xs font-medium text-pending-700">
      Test environment: this server uses a development ledger, not the production blockchain.
    </div>
  );
}
