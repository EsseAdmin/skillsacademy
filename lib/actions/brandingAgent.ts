"use server";

import { revalidatePath } from "next/cache";
import { requireTenantSession } from "@/lib/authz";
import { Academies, Templates } from "@/lib/queries";
import { saveFile, deleteFile } from "@/lib/storage";
import { sniffImageExtension } from "@/lib/imageSniff";
import { isAiConfigured } from "@/lib/ai";
import { withAiMeter, isAiLimitError, aiLimitMessage } from "@/lib/aiUsage";
import { isAiTimeout } from "@/lib/aiErrors";
import { bucketKey, isLimited, recordAttempt } from "@/lib/rateLimit";
import { prepareBrandImage, BrandImageError } from "@/lib/brandImage";
import { proposeBranding } from "@/lib/aiBranding";
import { BRAND_FONTS, fallbackBrand, normaliseHex, type BrandProposal, type PaletteColor } from "@/lib/brandPalette";

// The Branding agent: the academy admin drops in a logo or brand image, the agent measures its colours and (with AI) chooses how
// they are used, the admin sees a live preview and can adjust it, and only "Apply" changes the academy. Applying creates a custom
// template (so the old look is still there) and, if asked, makes the picture the academy's logo. Undo puts both back.

export type BrandAgentState =
  | {
      error?: string;
      proposal?: BrandProposal;
      palette?: PaletteColor[];
      /** True when the AI chose the colours; false when rules did (AI not set up, allowance used up, or it failed). */
      usedAi?: boolean;
      /** Why the AI wasn't used, in words for the admin. */
      note?: string;
    }
  | undefined;

export type BrandApplyState =
  | {
      error?: string;
      success?: true;
      templateName?: string;
      newTemplateId?: string;
      previousTemplateId?: string;
      previousTemplateName?: string;
      logoChanged?: boolean;
      previousLogoPath?: string | null;
      newLogoPath?: string | null;
    }
  | undefined;

const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const MAX_CUSTOM_TEMPLATES = 25;
// One server action has to answer inside Netlify's ~30 seconds.
const AI_TIMEOUT_MS = 22_000;
const ANALYSES_PER_HOUR = 30;

async function readFile(formData: FormData, field: string): Promise<Buffer | null> {
  const f = formData.get(field);
  if (!(f instanceof File) || f.size === 0) return null;
  return Buffer.from(await f.arrayBuffer());
}

/** Reads the picture and proposes a brand look. Changes nothing. */
export async function analyseBrandImage(slug: string, formData: FormData): Promise<BrandAgentState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academy = await Academies.byId(session.academyId!);
  if (!academy) return { error: "Academy not found." };

  const bucket = bucketKey("brand-agent", academy.id);
  if (await isLimited(bucket, ANALYSES_PER_HOUR, 3600)) return { error: "That's a lot of pictures in a short time. Please try again in a little while." };
  await recordAttempt(bucket);

  const buf = await readFile(formData, "preview");
  if (!buf) return { error: "Choose a picture first." };
  let prepared;
  try {
    prepared = prepareBrandImage(buf);
  } catch (err) {
    return { error: err instanceof BrandImageError ? err.message : "That picture couldn't be read." };
  }

  const fallback = (note: string): BrandAgentState => ({
    proposal: fallbackBrand(prepared.palette, academy.name),
    palette: prepared.palette,
    usedAi: false,
    note,
  });

  if (!isAiConfigured()) return fallback("AI isn't set up on this platform yet, so the colours were picked from your picture by rules. You can still adjust them below.");
  try {
    const proposal = await withAiMeter({ academyId: academy.id, userId: session.userId, source: "generate", label: "Branding from a picture" }, () =>
      proposeBranding({ png: prepared.visionPng, palette: prepared.palette, academyName: academy.name, timeoutMs: AI_TIMEOUT_MS })
    );
    return { proposal, palette: prepared.palette, usedAi: true };
  } catch (err) {
    if (isAiLimitError(err)) return fallback(`${aiLimitMessage(err)} The colours were picked from your picture by rules instead.`);
    if (isAiTimeout(err)) return fallback("The AI took too long, so the colours were picked from your picture by rules instead. You can adjust them below, or try again.");
    console.error("[ai] branding failed:", err);
    return fallback("The AI couldn't look at the picture just now, so the colours were picked from it by rules instead. You can adjust them below, or try again.");
  }
}

/** Applies a (possibly edited) proposal: creates a custom template and switches to it, and optionally sets the picture as the logo. */
export async function applyBrandProposal(slug: string, formData: FormData): Promise<BrandApplyState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academyId = session.academyId!;
  const academy = await Academies.byId(academyId);
  if (!academy) return { error: "Academy not found." };

  const name = String(formData.get("name") || "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) return { error: "Give this look a name." };
  const primary = normaliseHex(formData.get("primary_color"));
  const secondary = normaliseHex(formData.get("secondary_color"));
  const accent = normaliseHex(formData.get("accent_color"));
  if (!primary || !secondary || !accent) return { error: "Each colour must be a valid colour." };
  const font = String(formData.get("font_heading") || "Inter");
  if (!(BRAND_FONTS as readonly string[]).includes(font)) return { error: "Choose one of the listed fonts." };

  const existing = await Templates.listCustomByAcademy(academyId);
  if (existing.length >= MAX_CUSTOM_TEMPLATES) return { error: `You already have ${MAX_CUSTOM_TEMPLATES} custom templates. Delete one you no longer use on the Branding page first.` };

  // The logo, if the admin wants the picture used as one. Checked before anything is changed.
  const wantLogo = formData.get("use_as_logo") === "1";
  let logoBuf: Buffer | null = null;
  let logoExt: string | null = null;
  if (wantLogo) {
    logoBuf = await readFile(formData, "logo");
    if (!logoBuf) return { error: "The picture is no longer available to use as the logo. Drop it in again." };
    if (logoBuf.length > LOGO_MAX_BYTES) return { error: "That picture is too large to use as a logo (the limit is 2MB). The colours can still be applied without it." };
    logoExt = sniffImageExtension(logoBuf);
    if (!logoExt) return { error: "The logo must be a PNG, JPG, GIF, WebP or SVG image." };
  }

  const previous = await Templates.byId(academy.template_id);
  const template = await Templates.createCustom({
    academy_id: academyId,
    name,
    description: "Created from your brand picture by the Branding agent.",
    primary_color: primary,
    secondary_color: secondary,
    accent_color: accent,
    font_heading: font,
  });
  await Academies.update(academyId, { template_id: template.id });

  let newLogoPath: string | null = null;
  if (logoBuf && logoExt) {
    newLogoPath = `academy-logos/${academyId}/${crypto.randomUUID()}.${logoExt}`;
    await saveFile(newLogoPath, logoBuf);
    // The old logo file is kept (Undo can put it back); an unused file is harmless.
    await Academies.setLogoImage(academyId, newLogoPath);
  }

  revalidatePath(`/a/${slug}`, "layout");
  revalidatePath(`/a/${slug}/admin/branding`);
  return {
    success: true,
    templateName: template.name,
    newTemplateId: template.id,
    previousTemplateId: previous?.id,
    previousTemplateName: previous?.name,
    logoChanged: !!newLogoPath,
    previousLogoPath: academy.logo_image_path ?? null,
    newLogoPath,
  };
}

/** Puts the academy back as it was before an Apply: the previous template, the previous logo, and removes what Apply made. */
export async function undoBrandApply(slug: string, formData: FormData): Promise<BrandApplyState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academyId = session.academyId!;
  const academy = await Academies.byId(academyId);
  if (!academy) return { error: "Academy not found." };
  const newId = String(formData.get("newTemplateId") || "");
  const prevId = String(formData.get("previousTemplateId") || "");

  // Only a template this academy can use, and only a custom one this academy made may be removed.
  const usable = await Templates.all(academyId);
  const previous = usable.find((t) => t.id === prevId);
  const created = usable.find((t) => t.id === newId && t.academy_id === academyId);
  if (!previous || !created) return { error: "There's nothing to undo any more." };
  if (academy.template_id !== created.id) return { error: "The look has been changed since, so this can't be undone from here. Pick a template on the Branding page instead." };

  await Academies.update(academyId, { template_id: previous.id });
  await Templates.removeCustom(created.id, academyId);

  // Logo: only restore when the current logo is still the one Apply set, and the old path is one of this academy's own.
  const newLogo = String(formData.get("newLogoPath") || "");
  const prevLogo = String(formData.get("previousLogoPath") || "");
  const own = (p: string) => p.startsWith(`academy-logos/${academyId}/`) && !p.includes("..");
  if (newLogo && own(newLogo) && academy.logo_image_path === newLogo) {
    await Academies.setLogoImage(academyId, prevLogo && own(prevLogo) ? prevLogo : null);
    try { await deleteFile(newLogo); } catch { /* an orphaned file is harmless */ }
  }
  revalidatePath(`/a/${slug}`, "layout");
  revalidatePath(`/a/${slug}/admin/branding`);
  return { success: true, templateName: previous.name };
}
