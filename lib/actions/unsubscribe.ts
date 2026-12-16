"use server";

import { redirect } from "next/navigation";
import { Academies, Users } from "@/lib/queries";
import { exec, nowIso } from "@/lib/db";
import { validUnsubscribeToken } from "@/lib/unsubscribe";

/** Stops academy-wide announcements and promotions for the learner the signed link belongs to. */
export async function unsubscribeLearner(slug: string, formData: FormData) {
  const userId = String(formData.get("u") || "");
  const token = String(formData.get("t") || "");
  const academy = await Academies.bySlug(slug);
  const user = academy && validUnsubscribeToken(userId, token) ? await Users.byId(userId) : undefined;
  if (academy && user && user.academy_id === academy.id) {
    await exec("UPDATE users SET email_unsubscribed_at = COALESCE(email_unsubscribed_at, $1) WHERE id = $2", [nowIso(), user.id]);
  }
  redirect(`/a/${slug}/unsubscribe?u=${encodeURIComponent(userId)}&t=${encodeURIComponent(token)}&done=1`);
}
