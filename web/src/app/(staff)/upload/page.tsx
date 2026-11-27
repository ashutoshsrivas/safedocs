import type { Metadata } from "next";
import { PageContainer } from "@/components/layout/page";
import { NoAccess } from "@/components/no-access";
import { PageHeader } from "@/components/ui/primitives";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { env } from "@/server/env";
import { UploadFlow } from "./upload-flow";

export const metadata: Metadata = { title: "Upload scans" };

export default async function UploadPage() {
  const auth = await requirePageAuth();
  if (!hasPermission(auth, "documents:issue")) return <NoAccess />;
  return (
    <PageContainer className="max-w-6xl">
      <PageHeader
        title="Upload scanned documents"
        description="Register existing paper marksheets and degrees. Each scan is stored encrypted, fingerprinted and anchored on the blockchain; you then download a QR code and link to attach to the original."
      />
      <UploadFlow maxMb={env().MAX_UPLOAD_MB} />
    </PageContainer>
  );
}
