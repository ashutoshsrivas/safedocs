import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4">
      <div className="max-w-sm text-center">
        <p className="font-serif text-5xl text-ink-900">404</p>
        <h1 className="mt-3 text-lg font-semibold">This page does not exist</h1>
        <p className="mt-1 text-[0.8125rem] text-muted">Check the address, or start again from the verification page.</p>
        <Link href="/" className={buttonClasses({ className: "mt-5" })}>
          Go to verification
        </Link>
      </div>
    </main>
  );
}
