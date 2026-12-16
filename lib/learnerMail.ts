// Emails from academy admins and instructors to learners: to everyone in the academy, to the learners on one course, or (admin
// promotions) to learners who are NOT yet on a course. This file decides WHO may email WHOM and builds and sends the messages.
import { queryAll, queryOne, exec, newId, nowIso } from "@/lib/db";
import { COMPLETED, LAST_ACTIVITY, inactiveCutoff } from "@/lib/analytics";
import type { SessionPayload } from "@/lib/auth";
import { agentCoursesFor } from "@/lib/aiAgent";
import { sendEmail } from "@/lib/email";
import { unsubscribeToken } from "@/lib/unsubscribe";
import { getT, normalizeLang } from "@/lib/i18n";
import type { Academy } from "@/lib/queries";
import { MAX_SUBJECT, MAX_BODY, MAX_RECIPIENTS, SENDS_PER_HOUR } from "@/lib/learnerMailLimits";

export type MailKind = "message" | "promotion";
export type Audience = { scope: "academy" } | { scope: "course"; courseId: string } | { scope: "not-enrolled"; courseId: string } | { scope: "stalled"; courseId: string };

export { MAX_SUBJECT, MAX_BODY, MAX_RECIPIENTS, SENDS_PER_HOUR };

export interface Recipient { id: string; name: string; email: string }
export type AudienceResult =
  | { ok: true; recipients: Recipient[]; label: string; courseTitle: string | null; courseId: string | null }
  | { ok: false; error: string };

const BASE_LEARNERS = `u.academy_id = $1 AND u.role = 'LEARNER' AND u.is_active = 1
  AND NOT (u.self_registered = 1 AND u.email_verified_at IS NULL)`; // an unverified address is not ours to write to

/** Who this person is allowed to email, and the list of learners that means. */
export async function resolveAudience(session: SessionPayload, aud: Audience): Promise<AudienceResult> {
  const academyId = session.academyId;
  if (!academyId || (session.role !== "ACADEMY_ADMIN" && session.role !== "INSTRUCTOR")) return { ok: false, error: "You can't email learners." };
  const isAdmin = session.role === "ACADEMY_ADMIN";

  if (aud.scope === "academy") {
    if (!isAdmin) return { ok: false, error: "Only an academy admin can email the whole academy. Choose one of your courses." };
    const rows = await queryAll<Recipient>(
      `SELECT u.id, u.name, u.email FROM users u WHERE ${BASE_LEARNERS} AND u.email_unsubscribed_at IS NULL ORDER BY u.name`,
      [academyId]
    );
    return { ok: true, recipients: dedupe(rows), label: "everyone in the academy", courseTitle: null, courseId: null };
  }

  const courses = await agentCoursesFor(session);
  const course = courses.find((c) => c.id === aud.courseId);
  if (!course) return { ok: false, error: isAdmin ? "That course wasn't found." : "You can only email learners on courses you teach." };

  if (aud.scope === "not-enrolled") {
    if (!isAdmin) return { ok: false, error: "Only an academy admin can promote a course to the whole academy." };
    const rows = await queryAll<Recipient>(
      `SELECT u.id, u.name, u.email FROM users u WHERE ${BASE_LEARNERS} AND u.email_unsubscribed_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.learner_id = u.id AND e.course_id = $2 AND e.payment_status <> 'unpaid')
       ORDER BY u.name`,
      [academyId, course.id]
    );
    return { ok: true, recipients: dedupe(rows), label: `learners not yet on “${course.title}”`, courseTitle: course.title, courseId: course.id };
  }

  // Learners on the course who have not finished and have done nothing for a while (the "Learning insights" reminder). Like a message
  // about their own course, it reaches them even if they unsubscribed from announcements.
  if (aud.scope === "stalled") {
    const rows = await queryAll<Recipient>(
      `SELECT DISTINCT u.id, u.name, u.email FROM users u
         JOIN enrollments e ON e.learner_id = u.id AND e.course_id = $2 AND e.academy_id = $1
         JOIN (${LAST_ACTIVITY}) la ON la.enrollment_id = e.id
        WHERE ${BASE_LEARNERS} AND e.payment_status <> 'unpaid' AND NOT ${COMPLETED} AND la.last_ts < $3
        ORDER BY u.name`,
      [academyId, course.id, inactiveCutoff()]
    );
    return { ok: true, recipients: dedupe(rows), label: `learners on “${course.title}” who have gone quiet`, courseTitle: course.title, courseId: course.id };
  }

  // Learners on the course: this is a message about their own course, so it also reaches people who unsubscribed from announcements.
  const rows = await queryAll<Recipient>(
    `SELECT u.id, u.name, u.email FROM users u WHERE ${BASE_LEARNERS}
       AND EXISTS (SELECT 1 FROM enrollments e WHERE e.learner_id = u.id AND e.course_id = $2 AND e.payment_status <> 'unpaid')
     ORDER BY u.name`,
    [academyId, course.id]
  );
  return { ok: true, recipients: dedupe(rows), label: `learners on “${course.title}”`, courseTitle: course.title, courseId: course.id };
}

function dedupe(rows: Recipient[]): Recipient[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    const k = r.email.trim().toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const firstName = (name: string) => (name.trim().split(/\s+/)[0] || name).slice(0, 40);

export interface BuiltEmail { subject: string; html: string; text: string; headers?: Record<string, string> }

/** One personalised email: greeting, the message, a sign-off, an optional button, and a footer saying why and how to stop. */
export function buildLearnerEmail(opts: {
  academy: Pick<Academy, "slug" | "name" | "logo_text" | "language">;
  origin: string;
  recipient: Recipient;
  senderName: string;
  subject: string;
  body: string;
  button?: { label: string; href: string };
  testPrefix?: boolean;
}): BuiltEmail {
  const t = getT(normalizeLang(opts.academy.language));
  const unsub = `${opts.origin}/a/${opts.academy.slug}/unsubscribe?u=${encodeURIComponent(opts.recipient.id)}&t=${unsubscribeToken(opts.recipient.id)}`;
  const greeting = t("mail_greeting", { name: firstName(opts.recipient.name) });
  const signoff = t("mail_signoff", { sender: opts.senderName, academy: opts.academy.name });
  const why = t("mail_footer_why", { academy: opts.academy.name });
  const subject = (opts.testPrefix ? "[Test] " : "") + opts.subject;
  const paras = opts.body.replace(/\r\n/g, "\n").split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;line-height:1.6">${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  const button = opts.button
    ? `<p style="margin:22px 0"><a href="${esc(opts.button.href)}" style="background:#0B1F3B;color:#fff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:600;display:inline-block">${esc(opts.button.label)}</a></p>`
    : "";
  const html = `
    <div lang="${normalizeLang(opts.academy.language)}" style="font-family:-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;color:#0B1F3B">
      <div style="font-weight:700;font-size:18px;padding:0 0 14px;border-bottom:1px solid #e5e7eb;margin-bottom:20px">${esc(opts.academy.logo_text || opts.academy.name)}</div>
      <p style="margin:0 0 14px">${esc(greeting)}</p>
      ${paras}${button}
      <p style="margin:18px 0 0;color:#374151">${esc(signoff)}</p>
      <p style="font-size:12px;color:#6b7280;margin:28px 0 0;border-top:1px solid #e5e7eb;padding-top:14px">${esc(why)}<br><a href="${esc(unsub)}" style="color:#6b7280">${esc(t("mail_unsubscribe_link"))}</a></p>
    </div>`;
  const text = `${greeting}\n\n${opts.body}\n\n${opts.button ? `${opts.button.label}: ${opts.button.href}\n\n` : ""}${signoff}\n\n--\n${why}\n${t("mail_unsubscribe_link")}: ${unsub}`;
  return { subject, html, text, headers: { "List-Unsubscribe": `<${unsub}>` } };
}

export interface SendReport { ok: boolean; error?: string; recipients: number; sent: number; failed: number; skipped: number; messageId?: string }

/** Sends with a small amount of parallelism and a time budget, so a send finishes inside the hosting request limit. */
async function sendAll(jobs: { to: string; mail: BuiltEmail }[], replyTo: string | undefined, budgetMs = 22_000): Promise<{ sent: number; failed: number; skipped: number }> {
  const started = Date.now();
  let i = 0, sent = 0, failed = 0;
  const worker = async () => {
    while (i < jobs.length) {
      if (Date.now() - started > budgetMs) return;
      const job = jobs[i++];
      const r = await sendEmail({ to: job.to, subject: job.mail.subject, html: job.mail.html, text: job.mail.text, replyTo, headers: job.mail.headers });
      if (r.ok) sent++; else failed++;
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return { sent, failed, skipped: Math.max(0, jobs.length - sent - failed) };
}

/** Sends the message to the audience and records it in the history. */
export async function sendToAudience(input: {
  session: SessionPayload;
  academy: Academy;
  origin: string;
  audience: Audience;
  kind: MailKind;
  subject: string;
  body: string;
  buttonLabel?: string;
  buttonHref?: string;
  senderEmail: string;
}): Promise<SendReport> {
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const body = input.body.replace(/\r\n/g, "\n").trim();
  const empty = { recipients: 0, sent: 0, failed: 0, skipped: 0 };
  if (!subject) return { ok: false, error: "Please write a subject.", ...empty };
  if (subject.length > MAX_SUBJECT) return { ok: false, error: `The subject can be at most ${MAX_SUBJECT} characters.`, ...empty };
  if (!body) return { ok: false, error: "Please write a message.", ...empty };
  if (body.length > MAX_BODY) return { ok: false, error: `The message can be at most ${MAX_BODY} characters.`, ...empty };

  const aud = await resolveAudience(input.session, input.audience);
  if (!aud.ok) return { ok: false, error: aud.error, ...empty };
  if (aud.recipients.length === 0) return { ok: false, error: `There is nobody to email: no learners match ${aud.label}.`, ...empty };
  if (aud.recipients.length > MAX_RECIPIENTS) {
    return { ok: false, error: `That is ${aud.recipients.length} learners, more than the ${MAX_RECIPIENTS} one send allows. Email one course at a time instead.`, ...empty };
  }

  const jobs = aud.recipients.map((r) => ({
    to: r.email,
    mail: buildLearnerEmail({
      academy: input.academy,
      origin: input.origin,
      recipient: r,
      senderName: input.session.name,
      subject,
      body,
      button: input.buttonLabel && input.buttonHref ? { label: input.buttonLabel, href: input.buttonHref } : undefined,
    }),
  }));
  const result = await sendAll(jobs, input.senderEmail);

  const id = newId();
  await exec(
    `INSERT INTO learner_messages (id, academy_id, sender_id, sender_name, sender_role, kind, scope, course_id, course_title, subject, body, recipient_count, sent_count, failed_count, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [id, input.academy.id, input.session.userId, input.session.name, input.session.role, input.kind, input.audience.scope, aud.courseId, aud.courseTitle, subject, body, jobs.length, result.sent, result.failed + result.skipped, nowIso()]
  );
  const allFailed = result.sent === 0;
  return {
    ok: !allFailed,
    error: allFailed ? "No email could be sent. Check that email is set up for the platform (Super Admin → System check), then try again." : undefined,
    recipients: jobs.length,
    sent: result.sent,
    failed: result.failed,
    skipped: result.skipped,
    messageId: id,
  };
}

/** A one-off copy to the sender, so the wording and look can be checked before it goes to learners. Not logged. */
export async function sendTestToSender(input: { academy: Academy; origin: string; session: SessionPayload; senderEmail: string; subject: string; body: string; buttonLabel?: string; buttonHref?: string }): Promise<{ ok: boolean; error?: string }> {
  const subject = input.subject.replace(/\s+/g, " ").trim();
  const body = input.body.trim();
  if (!subject || !body) return { ok: false, error: "Write a subject and a message first." };
  if (subject.length > MAX_SUBJECT || body.length > MAX_BODY) return { ok: false, error: "That is too long to send." };
  const mail = buildLearnerEmail({
    academy: input.academy,
    origin: input.origin,
    recipient: { id: input.session.userId, name: input.session.name, email: input.senderEmail },
    senderName: input.session.name,
    subject,
    body,
    button: input.buttonLabel && input.buttonHref ? { label: input.buttonLabel, href: input.buttonHref } : undefined,
    testPrefix: true,
  });
  const r = await sendEmail({ to: input.senderEmail, ...mail });
  return r.ok ? { ok: true } : { ok: false, error: "The test email couldn't be sent. Check that email is set up (Super Admin → System check)." };
}

export interface MessageRow {
  id: string; sender_name: string; sender_role: string; kind: string; scope: string; course_title: string | null;
  subject: string; recipient_count: number; sent_count: number; failed_count: number; created_at: string;
}

/** Sent history: an admin sees the whole academy's, an instructor only their own. */
export async function messageHistory(session: SessionPayload, limit = 50): Promise<MessageRow[]> {
  const base = `SELECT id, sender_name, sender_role, kind, scope, course_title, subject, recipient_count, sent_count, failed_count, created_at FROM learner_messages`;
  if (session.role === "ACADEMY_ADMIN") return queryAll<MessageRow>(`${base} WHERE academy_id = $1 ORDER BY created_at DESC LIMIT $2`, [session.academyId, limit]);
  return queryAll<MessageRow>(`${base} WHERE academy_id = $1 AND sender_id = $2 ORDER BY created_at DESC LIMIT $3`, [session.academyId, session.userId, limit]);
}

export async function countRecent(senderId: string): Promise<number> {
  const since = new Date(Date.now() - 3600_000).toISOString();
  return (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM learner_messages WHERE sender_id = $1 AND created_at >= $2", [senderId, since]))?.n ?? 0;
}
