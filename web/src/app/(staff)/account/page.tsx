import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page";
import { PageHeader } from "@/components/ui/primitives";
import { ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/constants";
import { requirePageAuth } from "@/server/auth/guard";
import { mfaRequiredFor } from "@/server/env";
import { ChangePasswordForm, SessionsSection, TwoFactorSection } from "./account-forms";

export const metadata: Metadata = { title: "Account" };

export default async function AccountPage() {
  const auth = await requirePageAuth({ allowIncompleteSetup: true });
  const mfaRequired = mfaRequiredFor(auth.user.role);
  const pending: string[] = [];
  if (auth.user.mustChangePassword) pending.push("replace your temporary password");
  if (mfaRequired && !auth.user.totpEnabled) pending.push("turn on two-factor sign-in");

  return (
    <PageContainer className="max-w-3xl">
      <PageHeader title="Account" description={`${auth.user.name} (${auth.user.email})`} />
      {pending.length > 0 ? (
        <div className="mb-6 rounded-lg border border-pending-100 bg-pending-50 px-5 py-4 text-[0.8125rem] text-pending-700">
          <p className="font-semibold">Finish securing your account</p>
          <p className="mt-1">Before you can use SafeDocs, {pending.join(" and ")}.</p>
        </div>
      ) : null}
      <div className="space-y-6">
        <p className="text-[0.8125rem] text-muted">
          Role: <span className="font-medium text-text">{ROLE_LABELS[auth.user.role]}</span>. {ROLE_DESCRIPTIONS[auth.user.role]}
        </p>
        <ChangePasswordForm required={auth.user.mustChangePassword} />
        <TwoFactorSection enabled={auth.user.totpEnabled} required={mfaRequired} />
        <SessionsSection />
      </div>
    </PageContainer>
  );
}
