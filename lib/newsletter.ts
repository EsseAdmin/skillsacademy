// The SkillAcademies.ai newsletter: a monthly digest of the Insights articles. People subscribe on the public site (or tick the optional box
// when they register to read an article), confirm their address from an emailed link, and can unsubscribe with one click from every email.
// Nothing is ever sent to the list by itself: an issue is a draft until the Super Admin presses Send, and every email carries its own
// unsubscribe link. Links are keyed hashes of the subscriber id (nothing extra is stored).
import { createHmac, timingSafeEqual } from "node:crypto";
import { exec, queryAll, queryOne, newId, nowIso } from "./db";
import { authSecret } from "./secret";
import { sendEmail } from "./email";
import { validateEmailIsReal } from "./emailValidation";
import { currentOrigin } from "./requestOrigin";
import { SITE_ARTICLES, articleBySlug, type SiteArticle } from "./siteArticles";
import { normaliseEmail, readerEmailKey, cleanReaderName } from "./articleReaders";

export const CONFIRM_RESEND_WAIT_MS = 60 * 1000;

export interface Subscriber {
  id: string;
  email: string;
  name: string | null;
  status: "pending" | "active" | "unsubscribed";
  source: string | null;
  consent_at: string;
  confirmed_at: string | null;
  unsubscribed_at: string | null;
  created_at: string;
}
export interface Issue {
  id: string;
  subject: string;
  intro: string;
  article_slugs: string;
  status: "draft" | "sending" | "sent";
  created_at: string;
  updated_at: string;
  sent_at: string | null;
  sent_count: number;
  failed_count: number;
}

const SUB_COLS = "id, email, name, status, source, consent_at, confirmed_at, unsubscribed_at, created_at";
const hmac = (label: string, id: string) => createHmac("sha256", authSecret()).update(`newsletter|${label}|${id}`).digest("hex").slice(0, 32);
export const confirmToken = (id: string) => hmac("confirm", id);
export const unsubscribeToken = (id: string) => hmac("unsubscribe", id);
export function validToken(kind: "confirm" | "unsubscribe", id: string, token: string): boolean {
  const a = Buffer.from(hmac(kind, id));
  const b = Buffer.from(String(token || ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---- signing up ------------------------------------------------------------------------------------------------------------------------

export type SubscribeResult = { ok: true } | { ok: false; error: string };

/** The public form. The reply is the same whether or not the address was already on the list, so it can't be used to find out who is. */
export async function requestSubscription(input: { email: string; name?: string; source: string; limited: boolean }): Promise<SubscribeResult> {
  const email = normaliseEmail(input.email);
  const check = await validateEmailIsReal(email);
  if (!check.valid) return { ok: false, error: check.reason || "Please enter a valid email address." };
  if (input.limited) return { ok: false, error: "Too many requests. Please try again in an hour." };

  const key = readerEmailKey(email);
  const now = nowIso();
  const name = cleanReaderName(input.name) || null;
  let sub = await queryOne<Subscriber & { last_confirm_sent_at: string | null }>("SELECT " + SUB_COLS + ", last_confirm_sent_at FROM newsletter_subscribers WHERE email_key = $1", [key]);
  if (sub && sub.status === "active") return { ok: true };
  if (sub?.last_confirm_sent_at && Date.now() - new Date(sub.last_confirm_sent_at).getTime() < CONFIRM_RESEND_WAIT_MS) return { ok: true };
  if (!sub) {
    const id = newId();
    await exec("INSERT INTO newsletter_subscribers (id, email, email_key, name, status, source, consent_at, created_at) VALUES ($1,$2,$3,$4,'pending',$5,$6,$6)", [id, email, key, name, input.source, now]);
    sub = (await queryOne<Subscriber & { last_confirm_sent_at: string | null }>("SELECT " + SUB_COLS + ", last_confirm_sent_at FROM newsletter_subscribers WHERE id = $1", [id]))!;
  } else {
    // A fresh request from someone who had left (or never confirmed) is a fresh consent.
    await exec("UPDATE newsletter_subscribers SET status = 'pending', consent_at = $1, name = COALESCE($2, name) WHERE id = $3", [now, name, sub.id]);
  }
  const origin = await currentOrigin();
  const link = `${origin}/newsletter/confirm?s=${encodeURIComponent(sub.id)}&t=${confirmToken(sub.id)}`;
  const text = `Please confirm that you want the SkillAcademies.ai newsletter (about once a month, with our latest Insights articles).\n\nConfirm here: ${link}\n\nIf you didn't ask for this, ignore this email and you won't hear from us again.`;
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:480px;margin:0 auto;color:#0B1F3B">
    <p>Please confirm that you want the SkillAcademies.ai newsletter: about once a month, with our latest Insights articles.</p>
    <p style="margin:24px 0"><a href="${esc(link)}" style="background:#E8A23A;color:#0B1F3B;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:4px;display:inline-block">Confirm my subscription</a></p>
    <p style="font-size:13px;color:#6b7280">If you didn't ask for this, ignore this email and you won't hear from us again.</p></div>`;
  const sent = await sendEmail({ to: email, subject: "Confirm your SkillAcademies.ai newsletter subscription", html, text });
  const noKeyOutsideLive = !sent.ok && !process.env.RESEND_API_KEY && (process.env.NODE_ENV !== "production" || process.env.SIGNUP_CODE_WITHOUT_MAIL === "1");
  if (!sent.ok && !noKeyOutsideLive) return { ok: false, error: "We couldn't send the email just now. Please check the address and try again in a minute." };
  await exec("UPDATE newsletter_subscribers SET last_confirm_sent_at = $1 WHERE id = $2", [now, sub.id]);
  return { ok: true };
}

/** For readers who ticked the optional box: their address was just confirmed by an emailed code, so they join as confirmed. */
export async function addConfirmedSubscriber(email: string, name: string, source: string): Promise<void> {
  const e = normaliseEmail(email);
  const key = readerEmailKey(e);
  const now = nowIso();
  const existing = await queryOne<{ id: string }>("SELECT id FROM newsletter_subscribers WHERE email_key = $1", [key]);
  if (existing) {
    await exec("UPDATE newsletter_subscribers SET status = 'active', consent_at = $1, confirmed_at = $1, unsubscribed_at = NULL WHERE id = $2 AND status <> 'active'", [now, existing.id]);
  } else {
    await exec("INSERT INTO newsletter_subscribers (id, email, email_key, name, status, source, consent_at, confirmed_at, created_at) VALUES ($1,$2,$3,$4,'active',$5,$6,$6,$6)", [newId(), e, key, name || null, source, now]);
  }
}

export async function confirmSubscription(id: string, token: string): Promise<boolean> {
  if (!validToken("confirm", id, token)) return false;
  const now = nowIso();
  const r = await queryOne<{ id: string }>("UPDATE newsletter_subscribers SET status = 'active', confirmed_at = COALESCE(confirmed_at, $1), unsubscribed_at = NULL WHERE id = $2 AND status <> 'unsubscribed' RETURNING id", [now, id]);
  // Someone who left and then follows an old confirmation link is not re-added: they have to ask again.
  return !!r || !!(await queryOne("SELECT 1 FROM newsletter_subscribers WHERE id = $1 AND status = 'active'", [id]));
}

export async function unsubscribeSubscriber(id: string, token: string): Promise<boolean> {
  if (!validToken("unsubscribe", id, token)) return false;
  await exec("UPDATE newsletter_subscribers SET status = 'unsubscribed', unsubscribed_at = COALESCE(unsubscribed_at, $1) WHERE id = $2", [nowIso(), id]);
  return !!(await queryOne("SELECT 1 FROM newsletter_subscribers WHERE id = $1", [id]));
}

// ---- the list --------------------------------------------------------------------------------------------------------------------------

export const Subscribers = {
  list: () => queryAll<Subscriber>("SELECT " + SUB_COLS + " FROM newsletter_subscribers ORDER BY created_at DESC LIMIT 5000"),
  active: () => queryAll<Subscriber>("SELECT " + SUB_COLS + " FROM newsletter_subscribers WHERE status = 'active' ORDER BY created_at ASC"),
  counts: async () => {
    const rows = await queryAll<{ status: string; n: string }>("SELECT status, COUNT(*) AS n FROM newsletter_subscribers GROUP BY status");
    const c = { active: 0, pending: 0, unsubscribed: 0 };
    for (const r of rows) if (r.status in c) c[r.status as keyof typeof c] = Number(r.n);
    return c;
  },
  remove: (id: string) => exec("DELETE FROM newsletter_subscribers WHERE id = $1", [id]),
};

const csvCell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function subscribersCsv(rows: Subscriber[]): string {
  const head = ["Name", "Email", "Status", "Where they signed up", "Consent given", "Confirmed", "Unsubscribed"];
  return [head.join(","), ...rows.map((r) => [r.name, r.email, r.status, r.source, r.consent_at, r.confirmed_at, r.unsubscribed_at].map(csvCell).join(","))].join("\r\n") + "\r\n";
}

// ---- issues ----------------------------------------------------------------------------------------------------------------------------

const ISSUE_COLS = "id, subject, intro, article_slugs, status, created_at, updated_at, sent_at, sent_count, failed_count";
export const issueSlugs = (i: Pick<Issue, "article_slugs">) => i.article_slugs.split(",").filter(Boolean);

export const Issues = {
  list: () => queryAll<Issue>("SELECT " + ISSUE_COLS + " FROM newsletter_issues ORDER BY created_at DESC LIMIT 100"),
  get: (id: string) => queryOne<Issue>("SELECT " + ISSUE_COLS + " FROM newsletter_issues WHERE id = $1", [id]),
  /** Articles not yet in an issue that was sent (or is being sent), oldest first. */
  unsentArticles: async (): Promise<SiteArticle[]> => {
    const done = new Set<string>();
    for (const i of await queryAll<Issue>("SELECT " + ISSUE_COLS + " FROM newsletter_issues WHERE status <> 'draft'")) issueSlugs(i).forEach((s) => done.add(s));
    return SITE_ARTICLES.filter((a) => !done.has(a.slug)).sort((a, b) => a.published.localeCompare(b.published) || (a.series?.part ?? 0) - (b.series?.part ?? 0));
  },
  /** A draft with every article that has not gone out yet. The Super Admin edits the subject and intro before anything is sent. */
  createDraft: async (now = new Date()): Promise<{ ok: true; id: string } | { ok: false; error: string }> => {
    const articles = await Issues.unsentArticles();
    if (articles.length === 0) return { ok: false, error: "Every article has already been in a sent issue. Publish a new article first." };
    const month = now.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    const id = newId();
    const t = nowIso();
    await exec("INSERT INTO newsletter_issues (id, subject, intro, article_slugs, status, created_at, updated_at) VALUES ($1,$2,$3,$4,'draft',$5,$5)",
      [id, `SkillAcademies.ai Insights: ${month}`, "Here is what we have published on training and learning this month.", articles.map((a) => a.slug).join(","), t]);
    return { ok: true, id };
  },
  save: (id: string, subject: string, intro: string, slugs: string[]) =>
    exec("UPDATE newsletter_issues SET subject = $1, intro = $2, article_slugs = $3, updated_at = $4 WHERE id = $5 AND status = 'draft'",
      [subject.trim().slice(0, 150), intro.trim().slice(0, 2000), slugs.filter((s) => articleBySlug(s)).join(","), nowIso(), id]),
  removeDraft: (id: string) => exec("DELETE FROM newsletter_issues WHERE id = $1 AND status = 'draft'", [id]),
};

/** The email for one recipient (or a preview when there is no subscriber). */
export async function renderIssue(issue: Pick<Issue, "subject" | "intro" | "article_slugs">, subscriberId: string | null): Promise<{ subject: string; html: string; text: string; unsubscribeUrl: string }> {
  const origin = await currentOrigin();
  const articles = issueSlugs(issue).map((s) => articleBySlug(s)).filter((a): a is SiteArticle => !!a);
  const unsubscribeUrl = subscriberId ? `${origin}/newsletter/unsubscribe?s=${encodeURIComponent(subscriberId)}&t=${unsubscribeToken(subscriberId)}` : `${origin}/newsletter/unsubscribe`;
  const items = articles.map((a) => {
    const url = `${origin}/insights/${a.slug}`;
    return { a, url };
  });
  const text = [
    issue.intro, "",
    ...items.flatMap(({ a, url }) => [a.title, a.summary, `Read it: ${url}`, ""]),
    "You are receiving this because you subscribed to the SkillAcademies.ai newsletter.",
    `Unsubscribe: ${unsubscribeUrl}`,
  ].join("\n");
  const html = `<div style="font-family:-apple-system,Segoe UI,sans-serif;max-width:600px;margin:0 auto;color:#0B1F3B;line-height:1.6">
    <p style="font-size:13px;letter-spacing:.1em;text-transform:uppercase;color:#8a6420;margin:0 0 6px">SkillAcademies.ai Insights</p>
    <h1 style="font-size:24px;margin:0 0 14px">${esc(issue.subject)}</h1>
    <p>${esc(issue.intro).replace(/\n/g, "<br>")}</p>
    ${items.map(({ a, url }) => `<div style="border-top:1px solid #e5e7eb;margin-top:22px;padding-top:18px">
      <p style="font-size:12px;color:#6b7280;margin:0 0 4px">${esc(a.audience)}${a.series ? ` · Part ${a.series.part} of ${a.series.of}` : ""}</p>
      <h2 style="font-size:18px;margin:0 0 8px"><a href="${esc(url)}" style="color:#0B1F3B">${esc(a.title)}</a></h2>
      <p style="margin:0 0 10px">${esc(a.summary)}</p>
      <p style="margin:0"><a href="${esc(url)}" style="color:#254a9e;font-weight:600">Read the article →</a></p></div>`).join("")}
    <p style="font-size:12px;color:#6b7280;margin-top:34px;border-top:1px solid #e5e7eb;padding-top:14px">You are receiving this because you subscribed to the SkillAcademies.ai newsletter. <a href="${esc(unsubscribeUrl)}" style="color:#6b7280">Unsubscribe</a>.</p></div>`;
  return { subject: issue.subject, html, text, unsubscribeUrl };
}

const headersFor = (url: string) => ({ "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });

/** A test copy to one address the Super Admin types in. The unsubscribe link in it does nothing. */
export async function sendIssueTest(issue: Issue, to: string): Promise<{ ok: boolean; error?: string }> {
  const email = normaliseEmail(to);
  const check = await validateEmailIsReal(email);
  if (!check.valid) return { ok: false, error: check.reason || "That address isn't valid." };
  const r = await renderIssue(issue, null);
  const sent = await sendEmail({ to: email, subject: `[Test] ${r.subject}`, html: r.html, text: r.text });
  return sent.ok ? { ok: true } : { ok: false, error: sent.error || "Not sent." };
}

/**
 * Sends the issue to every confirmed subscriber. The draft is claimed first (so a double click can't send twice) and each delivery is
 * recorded, so if it is interrupted pressing Send again carries on with whoever has not had it. Returns the totals.
 */
export async function sendIssue(id: string): Promise<{ ok: boolean; error?: string; sent: number; failed: number }> {
  const claimed = await queryOne<Issue>("UPDATE newsletter_issues SET status = 'sending', updated_at = $1 WHERE id = $2 AND status IN ('draft','sending') RETURNING " + ISSUE_COLS, [nowIso(), id]);
  if (!claimed) return { ok: false, error: "This issue has already been sent.", sent: 0, failed: 0 };
  if (issueSlugs(claimed).length === 0) {
    await exec("UPDATE newsletter_issues SET status = 'draft' WHERE id = $1", [id]);
    return { ok: false, error: "Add at least one article first.", sent: 0, failed: 0 };
  }
  const done = new Set((await queryAll<{ subscriber_id: string }>("SELECT subscriber_id FROM newsletter_deliveries WHERE issue_id = $1 AND ok = 1", [id])).map((r) => r.subscriber_id));
  const todo = (await Subscribers.active()).filter((s) => !done.has(s.id));
  let sent = 0, failed = 0;
  for (let i = 0; i < todo.length; i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async (s) => {
      const r = await renderIssue(claimed, s.id);
      const res = await sendEmail({ to: s.email, subject: r.subject, html: r.html, text: r.text, headers: headersFor(r.unsubscribeUrl) });
      if (res.ok) sent++; else failed++;
      await exec("INSERT INTO newsletter_deliveries (issue_id, subscriber_id, ok, sent_at) VALUES ($1,$2,$3,$4) ON CONFLICT (issue_id, subscriber_id) DO UPDATE SET ok = $3, sent_at = $4", [id, s.id, res.ok ? 1 : 0, nowIso()]);
    }));
  }
  const tot = await queryOne<{ ok: string; bad: string }>("SELECT COALESCE(SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END),0) AS ok, COALESCE(SUM(CASE WHEN ok = 1 THEN 0 ELSE 1 END),0) AS bad FROM newsletter_deliveries WHERE issue_id = $1", [id]);
  const totalOk = Number(tot?.ok ?? 0), totalBad = Number(tot?.bad ?? 0);
  // Fully delivered (or nobody on the list) closes the issue; if some failed it stays "sending" so Send can be pressed again for them.
  const finished = totalBad === 0;
  await exec("UPDATE newsletter_issues SET status = $1, sent_at = CASE WHEN $1 = 'sent' THEN $2 ELSE sent_at END, sent_count = $3, failed_count = $4, updated_at = $2 WHERE id = $5", [finished ? "sent" : "sending", nowIso(), totalOk, totalBad, id]);
  return { ok: true, sent, failed };
}
