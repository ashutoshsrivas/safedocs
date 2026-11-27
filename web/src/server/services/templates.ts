import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { DOCUMENT_KIND_LABELS, type DocumentKind } from "@/lib/constants";
import { formatLongDate } from "@/lib/template/placeholders";
import { TEMPLATE_PRESETS } from "@/lib/template/presets";
import {
  referencedAssetIds,
  templateDefinitionSchema,
  withCoreFields,
  type TemplateDefinition,
} from "@/lib/template/schema";
import { db } from "@/server/db";
import { batches, templates, templateVersions, type Template } from "@/server/db/schema";
import { env, verifyUrl } from "@/server/env";
import { badRequest, notFound } from "@/server/errors";
import type { SessionUser } from "@/server/auth/session";
import { renderTemplatePdf } from "@/server/pdf/render";
import { sha256Hex } from "@/server/security/crypto";
import type { RequestMeta } from "@/server/security/request";
import { assertAssetsExist, loadRenderAssets } from "./assets";
import { recordAudit } from "./audit";
import { canonicalJson } from "./identity";

export function definitionHash(definition: TemplateDefinition): string {
  return sha256Hex(canonicalJson(definition));
}

/** Validate a definition coming from the designer and make sure the core fields exist. */
export async function normalizeDefinition(input: unknown): Promise<TemplateDefinition> {
  const parsed = templateDefinitionSchema.parse(input);
  const definition = withCoreFields(parsed);
  const ids = new Set<string>();
  for (const el of definition.elements) {
    if (ids.has(el.id)) throw badRequest(`Two elements share the id ${el.id}.`);
    ids.add(el.id);
  }
  const keys = new Set<string>();
  for (const f of definition.fields) {
    if (keys.has(f.key)) throw badRequest(`The field key "${f.key}" is used twice.`);
    keys.add(f.key);
  }
  await assertAssetsExist(referencedAssetIds(definition));
  return definition;
}

export type TemplateListItem = Pick<
  Template,
  "id" | "name" | "description" | "kind" | "version" | "isArchived" | "updatedAt" | "definition"
> & { usage: number };

export async function listTemplates(opts: { includeArchived?: boolean } = {}): Promise<TemplateListItem[]> {
  const usage = db
    .select({ templateId: batches.templateId, n: sql<number>`count(*)::int`.as("n") })
    .from(batches)
    .groupBy(batches.templateId)
    .as("usage");
  const rows = await db
    .select({
      id: templates.id,
      name: templates.name,
      description: templates.description,
      kind: templates.kind,
      version: templates.version,
      isArchived: templates.isArchived,
      updatedAt: templates.updatedAt,
      definition: templates.definition,
      usage: sql<number>`coalesce(${usage.n}, 0)`,
    })
    .from(templates)
    .leftJoin(usage, eq(usage.templateId, templates.id))
    .where(opts.includeArchived ? undefined : eq(templates.isArchived, false))
    .orderBy(asc(templates.isArchived), desc(templates.updatedAt));
  return rows;
}

export async function getTemplate(id: string): Promise<Template> {
  const [row] = await db.select().from(templates).where(eq(templates.id, id)).limit(1);
  if (!row) throw notFound("Template not found.");
  return row;
}

export async function getTemplateVersion(templateId: string, version: number) {
  const [row] = await db
    .select()
    .from(templateVersions)
    .where(and(eq(templateVersions.templateId, templateId), eq(templateVersions.version, version)))
    .limit(1);
  if (!row) throw notFound("Template version not found.");
  return row;
}

export async function createTemplate(
  actor: SessionUser,
  input: { name: string; description?: string; kind: DocumentKind; presetId?: string; definition?: unknown },
  meta: RequestMeta,
): Promise<Template> {
  let raw: unknown = input.definition;
  if (!raw) {
    const preset = TEMPLATE_PRESETS.find((p) => p.id === input.presetId) ?? TEMPLATE_PRESETS[0]!;
    raw = preset.build();
  }
  const definition = await normalizeDefinition(raw);
  const template = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(templates)
      .values({
        name: input.name.trim(),
        description: input.description?.trim() ?? "",
        kind: input.kind,
        definition,
        createdBy: actor.id,
        updatedBy: actor.id,
      })
      .returning();
    await tx.insert(templateVersions).values({
      templateId: created!.id,
      version: 1,
      definition,
      definitionHash: definitionHash(definition),
      createdBy: actor.id,
    });
    return created!;
  });
  await recordAudit({ actor, action: "template.created", targetType: "template", targetId: template.id, details: { name: template.name }, meta });
  return template;
}

export async function updateTemplate(
  actor: SessionUser,
  id: string,
  input: { name?: string; description?: string; kind?: DocumentKind; definition?: unknown; expectedVersion?: number },
  meta: RequestMeta,
): Promise<Template> {
  const current = await getTemplate(id);
  if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
    throw badRequest(`Someone saved version ${current.version} while you were editing. Reload to see their changes.`);
  }
  const definition = input.definition !== undefined ? await normalizeDefinition(input.definition) : undefined;
  const changed = definition !== undefined && definitionHash(definition) !== definitionHash(current.definition);

  const updated = await db.transaction(async (tx) => {
    const nextVersion = changed ? current.version + 1 : current.version;
    const [row] = await tx
      .update(templates)
      .set({
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description.trim() } : {}),
        ...(input.kind !== undefined ? { kind: input.kind } : {}),
        ...(changed ? { definition, version: nextVersion } : {}),
        updatedBy: actor.id,
      })
      .where(eq(templates.id, id))
      .returning();
    if (changed) {
      await tx.insert(templateVersions).values({
        templateId: id,
        version: nextVersion,
        definition: definition!,
        definitionHash: definitionHash(definition!),
        createdBy: actor.id,
      });
    }
    return row!;
  });
  await recordAudit({
    actor,
    action: "template.updated",
    targetType: "template",
    targetId: id,
    details: { version: updated.version, definitionChanged: changed },
    meta,
  });
  return updated;
}

export async function setTemplateArchived(actor: SessionUser, id: string, archived: boolean, meta: RequestMeta) {
  await getTemplate(id);
  await db.update(templates).set({ isArchived: archived, updatedBy: actor.id }).where(eq(templates.id, id));
  await recordAudit({ actor, action: archived ? "template.archived" : "template.restored", targetType: "template", targetId: id, meta });
}

export function systemValues(input: { id: string; issueDate: string; kind: DocumentKind }): Record<string, string> {
  const config = env();
  return {
    "institution.name": config.INSTITUTION_NAME,
    "institution.address": config.INSTITUTION_ADDRESS,
    "document.id": input.id,
    "document.issueDate": formatLongDate(input.issueDate),
    "document.issueDateISO": input.issueDate,
    "document.verifyUrl": verifyUrl(input.id),
    "document.kind": DOCUMENT_KIND_LABELS[input.kind],
  };
}

export function sampleData(definition: TemplateDefinition): { fields: Record<string, string>; subjects: Record<string, string>[] } {
  const fields = Object.fromEntries(definition.fields.map((f) => [f.key, f.sample || f.label]));
  const subjects =
    definition.subjectFields.length === 0
      ? []
      : Array.from({ length: 6 }, (_, i) =>
          Object.fromEntries(
            definition.subjectFields.map((s) => [s.key, i === 0 ? s.sample || s.label : s.sample ? `${s.sample}` : `${s.label} ${i + 1}`]),
          ),
        );
  return { fields, subjects };
}

/** Render a watermarked specimen (never registered, never valid). */
export async function renderPreview(
  definition: TemplateDefinition,
  kind: DocumentKind,
  data?: { fields: Record<string, string>; subjects: Record<string, string>[] },
): Promise<Uint8Array> {
  const sample = data ?? sampleData(definition);
  const id = `${env().DOC_ID_PREFIX}-SPECIMEN`;
  const issueDate = new Date().toISOString().slice(0, 10);
  return renderTemplatePdf({
    definition,
    fields: sample.fields,
    subjects: sample.subjects,
    system: systemValues({ id, issueDate, kind }),
    qrText: `${env().APP_URL}/verify/specimen`,
    assets: await loadRenderAssets(referencedAssetIds(definition)),
    watermark: "SPECIMEN — NOT VALID",
    info: { title: "Specimen", subject: "Template preview", author: env().INSTITUTION_NAME, keywords: ["specimen"], createdAt: new Date() },
  });
}
