import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Designer } from "@/components/designer/designer";
import { hasPermission, requirePageAuth } from "@/server/auth/guard";
import { env } from "@/server/env";
import { AppError } from "@/server/errors";
import { getTemplate } from "@/server/services/templates";

export const metadata: Metadata = { title: "Template designer" };

export default async function TemplateDesignerPage({ params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePageAuth();
  if (!hasPermission(auth, "templates:read")) notFound();
  const { id } = await params;
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) notFound();

  let template;
  try {
    template = await getTemplate(parsed.data);
  } catch (err) {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  }
  const config = env();

  return (
    <Designer
      template={{
        id: template.id,
        name: template.name,
        description: template.description,
        kind: template.kind,
        version: template.version,
        definition: template.definition,
      }}
      institution={{ name: config.INSTITUTION_NAME, address: config.INSTITUTION_ADDRESS }}
      docIdPrefix={config.DOC_ID_PREFIX}
      canEdit={hasPermission(auth, "templates:write") && !template.isArchived}
    />
  );
}
