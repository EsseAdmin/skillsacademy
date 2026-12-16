"use server";

import { revalidatePath } from "next/cache";
import { Academies, Courses, Plans, Users } from "@/lib/queries";
import { planHasPromotion, PROMOTION_UPGRADE_MESSAGE } from "@/lib/planFeatures";
import { requireTenantSession } from "@/lib/authz";
import { currentOrigin } from "@/lib/requestOrigin";
import { bucketKey, isLimited, recordAttempt } from "@/lib/rateLimit";
import { SENDS_PER_HOUR, countRecent, resolveAudience, sendTestToSender, sendToAudience, type Audience, type MailKind } from "@/lib/learnerMail";
import { campaignLink } from "@/lib/shareLinks";
import { getT, normalizeLang } from "@/lib/i18n";

export type MessageState = { ok?: boolean; error?: string; info?: string; sent?: number; failed?: number; recipients?: number } | undefined;
export type PreviewState = { ok: boolean; count?: number; label?: string; error?: string };

/** "academy", "course:<id>" or "not-enrolled:<id>" as chosen in the form. */
export async function parseAudience(raw: string): Promise<Audience | null> {
  if (raw === "academy") return { scope: "academy" };
  const m = /^(course|not-enrolled|stalled):([A-Za-z0-9_-]{1,64})$/.exec(raw);
  return m ? ({ scope: m[1] as "course" | "not-enrolled" | "stalled", courseId: m[2] } as Audience) : null;
}

/** How many learners a choice of audience reaches (shown before sending). */
export async function previewAudience(slug: string, audience: string): Promise<PreviewState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN", "INSTRUCTOR"]);
  const aud = await parseAudience(audience);
  if (!aud) return { ok: false, error: "Choose who to email." };
  if (aud.scope === "not-enrolled") {
    const academy = await Academies.byId(session.academyId!);
    if (!academy || !planHasPromotion((await Plans.byId(academy.plan_id))?.key)) return { ok: false, error: PROMOTION_UPGRADE_MESSAGE };
  }
  const r = await resolveAudience(session, aud);
  return r.ok ? { ok: true, count: r.recipients.length, label: r.label } : { ok: false, error: r.error };
}

export async function sendLearnerMessage(slug: string, kind: MailKind, _prev: MessageState, formData: FormData): Promise<MessageState> {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN", "INSTRUCTOR"]);
  if (kind === "promotion" && session.role !== "ACADEMY_ADMIN") return { error: "Only an academy admin can promote a course by email." };
  const academy = await Academies.byId(session.academyId!);
  const me = await Users.byId(session.userId);
  if (!academy || !me) return { error: "We couldn't find your account. Please sign in again." };
  // Promotion emails belong to the Growth and Enterprise plans; checked here, not just on the screen.
  if (kind === "promotion" && !planHasPromotion((await Plans.byId(academy.plan_id))?.key)) return { error: PROMOTION_UPGRADE_MESSAGE };

  const audience = await parseAudience(String(formData.get("audience") || ""));
  if (!audience) return { error: "Choose who to email." };
  if (kind === "promotion" && audience.scope !== "not-enrolled") return { error: "A promotion goes to learners who are not yet on the course." };
  if (kind === "message" && audience.scope === "not-enrolled") return { error: "Use the Promote page to email learners who are not on a course." };
  const subject = String(formData.get("subject") || "");
  const body = String(formData.get("body") || "");
  const intent = String(formData.get("intent") || "send");
  const origin = await currentOrigin();

  // A promotion carries a button to the course's public page, built here (never taken from the form) with email campaign tags.
  let buttonLabel: string | undefined;
  let buttonHref: string | undefined;
  if (kind === "promotion" && audience.scope === "not-enrolled") {
    const course = await Courses.byId(audience.courseId);
    if (!course || course.academy_id !== academy.id) return { error: "That course wasn't found." };
    if (!course.is_published || !academy.is_published) return { error: "Publish the course (and the academy site) before promoting it: learners need a public page to land on." };
    buttonLabel = getT(normalizeLang(academy.language))("mail_view_course");
    buttonHref = campaignLink(origin, slug, course.id, { source: "email", medium: "email", campaign: `promo-${course.id.slice(0, 8)}` });
  }

  const common = { academy, origin, session, senderEmail: me.email, subject, body, buttonLabel, buttonHref };

  if (intent === "test") {
    const tb = bucketKey("learner-mail-test", session.userId);
    if (await isLimited(tb, 20, 3600)) return { error: "Too many test emails. Please try again in an hour." };
    await recordAttempt(tb);
    const r = await sendTestToSender(common);
    return r.ok ? { ok: true, info: `A test copy was sent to ${me.email}.` } : { error: r.error };
  }

  if ((await countRecent(session.userId)) >= SENDS_PER_HOUR) return { error: `You can send ${SENDS_PER_HOUR} emails an hour. Please try again later.` };
  const report = await sendToAudience({ ...common, audience, kind });
  if (report.messageId) revalidatePath(`/a/${slug}`, "layout");
  if (!report.ok) return { error: report.error, recipients: report.recipients, failed: report.failed };
  return { ok: true, sent: report.sent, failed: report.failed + report.skipped, recipients: report.recipients };
}
