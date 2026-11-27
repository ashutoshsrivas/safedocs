import Link from "next/link";
import { ShieldAlert } from "lucide-react";
import { PageContainer } from "@/components/layout/page";
import { buttonClasses } from "@/components/ui/button";

export function NoAccess() {
  return (
    <PageContainer className="max-w-xl">
      <div className="rounded-lg border border-line bg-surface p-8 text-center">
        <ShieldAlert className="mx-auto size-8 text-ink-300" aria-hidden />
        <p className="mt-3 font-medium">Your role does not include this page</p>
        <p className="mt-1 text-[0.8125rem] text-muted">Ask an administrator to change your role if you need access.</p>
        <Link href="/dashboard" className={buttonClasses({ variant: "secondary", className: "mt-4" })}>
          Back to dashboard
        </Link>
      </div>
    </PageContainer>
  );
}
