"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdminSession } from "@/lib/authz";
import { saHref } from "@/lib/superAdminPath";
import { bucketKey, clientIp, isLimited, recordAttempt } from "@/lib/rateLimit";
import { Issues, Subscribers, confirmSubscription, requestSubscription, sendIssue, sendIssueTest, unsubscribeSubscriber } from "@/lib/newsletter";

export interface SignupState { done?: boolean; error?: string }

/** The public "Subscribe" form. Sends a confirmation email; nobody is on the list until they follow its link. */
export async function subscribeNewsletter(_prev: SignupState | undefined, formData: FormData): Promise<SignupState> {
  // A hidden field that people never see: only automated form fillers complete it. They are told it worked and nothing is sent.
  if (String(formData.get("website") ?? "").trim()) return { done: true };
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const ip = await clientIp();
  const byEmail = bucketKey("newsletter-email", email);
  const byIp = bucketKey("newsletter-ip", ip);
  const limited = (await isLimited(byEmail, 4, 3600)) || (await isLimited(byIp, 15, 3600));
  const r = await requestSubscription({ email, name: String(formData.get("name") ?? ""), source: String(formData.get("source") ?? "Website").slice(0, 40), limited });
  if (!r.ok) return { error: r.error };
  await recordAttempt(byEmail);
  await recordAttempt(byIp);
  return { done: true };
}

export async function confirmNewsletter(formData: FormData) {
  const s = String(formData.get("s") ?? "");
  const t = String(formData.get("t") ?? "");
  const ok = await confirmSubscription(s, t);
  redirect(`/newsletter/confirm?${ok ? "done=1" : "bad=1"}`);
}

export async function unsubscribeNewsletter(formData: FormData) {
  const ok = await unsubscribeSubscriber(String(formData.get("s") ?? ""), String(formData.get("t") ?? ""));
  redirect(`/newsletter/unsubscribe?${ok ? "done=1" : "bad=1"}`);
}

// ---- Super Admin -----------------------------------------------------------------------------------------------------------------------

const back = (q = "") => redirect(saHref(`/super-admin/newsletter${q}`));
const msg = (kind: "ok" | "err", text: string) => `?${kind}=${encodeURIComponent(text)}`;

export async function createIssueDraft() {
  await requireSuperAdminSession();
  const r = await Issues.createDraft();
  revalidatePath("/super-admin/newsletter");
  if (!r.ok) back(msg("err", r.error));
  else redirect(saHref(`/super-admin/newsletter?issue=${r.id}&ok=${encodeURIComponent("Draft created. Check it, then send yourself a test.")}`));
}

export async function saveIssue(formData: FormData) {
  await requireSuperAdminSession();
  const id = String(formData.get("id") ?? "");
  await Issues.save(id, String(formData.get("subject") ?? ""), String(formData.get("intro") ?? ""), formData.getAll("slug").map(String));
  redirect(saHref(`/super-admin/newsletter?issue=${id}&ok=${encodeURIComponent("Saved.")}`));
}

export async function deleteIssueDraft(formData: FormData) {
  await requireSuperAdminSession();
  await Issues.removeDraft(String(formData.get("id") ?? ""));
  back(msg("ok", "Draft deleted."));
}

export async function sendIssueTestAction(formData: FormData) {
  await requireSuperAdminSession();
  const id = String(formData.get("id") ?? "");
  const issue = await Issues.get(id);
  if (!issue) return back(msg("err", "Issue not found."));
  const r = await sendIssueTest(issue, String(formData.get("to") ?? ""));
  redirect(saHref(`/super-admin/newsletter?issue=${id}&${r.ok ? "ok" : "err"}=${encodeURIComponent(r.ok ? "Test email sent." : r.error || "Not sent.")}`));
}

/** Only sends when the "I'm ready to send to everyone" box is ticked. This is the only place an issue goes to the whole list. */
export async function sendIssueAction(formData: FormData) {
  await requireSuperAdminSession();
  const id = String(formData.get("id") ?? "");
  if (formData.get("confirm") !== "on") redirect(saHref(`/super-admin/newsletter?issue=${id}&err=${encodeURIComponent("Tick the box to confirm you want to send this to every subscriber.")}`));
  const r = await sendIssue(id);
  revalidatePath("/super-admin/newsletter");
  if (!r.ok) back(msg("err", r.error || "Not sent."));
  back(msg(r.failed ? "err" : "ok", r.failed ? `Sent to ${r.sent}; ${r.failed} did not go. Press Send again to retry those.` : `Sent to ${r.sent} subscriber${r.sent === 1 ? "" : "s"}.`));
}

export async function removeSubscriber(formData: FormData) {
  await requireSuperAdminSession();
  await Subscribers.remove(String(formData.get("id") ?? ""));
  back(msg("ok", "Subscriber deleted."));
}
