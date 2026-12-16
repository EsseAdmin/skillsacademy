"use server";

import { redirect } from "next/navigation";
import { requireTenantSession } from "@/lib/authz";
import { runInsights, isInsightsError } from "@/lib/insights";
import { aiLimitMessage, isAiLimitError } from "@/lib/aiUsage";
import { bucketKey, isLimited, recordAttempt } from "@/lib/rateLimit";

/** The "Analyse my learners" button. Admin only; the academy comes from the session, never from the form. */
export async function runLearningInsights(slug: string, _formData: FormData) {
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const base = `/a/${slug}/admin/insights`;
  const bucket = bucketKey("insights-run", session.academyId!);
  if (await isLimited(bucket, 12, 3600)) redirect(`${base}?error=${encodeURIComponent("That's a lot of analyses in an hour. Please wait a little and try again.")}`);
  await recordAttempt(bucket);

  let target = base;
  try {
    const r = await runInsights({ academyId: session.academyId!, userId: session.userId });
    target = `${base}?report=${r.reportId}${r.source === "rules" ? "&note=rules" : ""}`;
  } catch (err) {
    if (isAiLimitError(err)) {
      // No allowance left: still give the admin something useful (the rule-based report) and say why.
      try {
        const r = await runInsights({ academyId: session.academyId!, userId: session.userId, useAi: false });
        target = `${base}?report=${r.reportId}&note=limit`;
      } catch {
        target = `${base}?error=${encodeURIComponent(aiLimitMessage(err))}`;
      }
    } else if (isInsightsError(err)) {
      target = `${base}?error=${encodeURIComponent(err.message)}`;
    } else {
      console.error("[insights] run failed:", err);
      target = `${base}?error=${encodeURIComponent("The analysis couldn't be completed just now. Please try again in a moment.")}`;
    }
  }
  redirect(target);
}
