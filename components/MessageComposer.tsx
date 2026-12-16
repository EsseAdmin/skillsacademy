"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import type { MessageState, PreviewState } from "@/lib/actions/learnerMessages";
import { MAX_BODY, MAX_SUBJECT } from "@/lib/learnerMailLimits";

export interface ComposerCourse { id: string; title: string; description: string; price: string; published: boolean }

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm font-normal";
const label = "text-xs font-semibold text-gray-600 grid gap-1.5";

// Write an email to learners. `promotion` mode is for the Promote page (a course's page link is added as a button for learners not yet
// on the course); `message` mode is for the Messages pages (the whole academy, or one course). Sending is a two-step click, and
// "Send a test to me" shows exactly what learners will get.
export default function MessageComposer({
  action,
  preview,
  kind,
  courses,
  canAcademy,
  academyName,
  senderEmail,
  initialCourseId,
  initialAudience,
  initialSubject,
  initialBody,
}: {
  action: (prev: MessageState, fd: FormData) => Promise<MessageState>;
  preview: (audience: string) => Promise<PreviewState>;
  kind: "message" | "promotion";
  courses: ComposerCourse[];
  canAcademy: boolean;
  academyName: string;
  senderEmail: string;
  initialCourseId?: string;
  /** From the Learning insights agent: "stalled:<course id>" plus a drafted subject and message, for the admin to review. */
  initialAudience?: string;
  initialSubject?: string;
  initialBody?: string;
}) {
  const promo = kind === "promotion";
  const firstCourse = courses.find((c) => c.id === initialCourseId) ?? courses[0];
  const stalledCourse = !promo && initialAudience?.startsWith("stalled:") ? courses.find((c) => `stalled:${c.id}` === initialAudience) : undefined;
  const [audience, setAudience] = useState(stalledCourse ? initialAudience! : promo ? `not-enrolled:${firstCourse?.id ?? ""}` : canAcademy ? "academy" : `course:${firstCourse?.id ?? ""}`);
  const [subject, setSubject] = useState(initialSubject ?? "");
  const [body, setBody] = useState(initialBody ?? "");
  const [edited, setEdited] = useState(!!(initialSubject || initialBody));
  const [count, setCount] = useState<PreviewState | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(action, undefined);
  const formRef = useRef<HTMLFormElement>(null);

  const courseId = audience.includes(":") ? audience.split(":")[1] : "";
  const course = courses.find((c) => c.id === courseId);

  // A promotion starts from the course's own details, until the person types their own.
  useEffect(() => {
    if (!promo || !course || edited) return;
    setSubject(`${course.title} — now open at ${academyName}`);
    setBody(`${course.description || `We've just opened "${course.title}".`}\n\n${course.price ? `Price: ${course.price}.` : ""}`.trim());
  }, [promo, course, edited, academyName]);

  useEffect(() => {
    let live = true;
    setCount(null);
    if (!audience || audience.endsWith(":")) return;
    preview(audience).then((r) => live && setCount(r)).catch(() => live && setCount({ ok: false, error: "Couldn't count the learners." }));
    return () => { live = false; };
  }, [audience, preview, state?.ok]);

  useEffect(() => { if (state) setConfirming(false); }, [state]);

  const n = count?.ok ? count.count ?? 0 : null;

  if (promo && courses.length === 0) return <p className="text-sm text-gray-500" data-testid="promo-none">Publish a course first, then you can promote it here.</p>;

  return (
    <form ref={formRef} action={formAction} className="grid gap-4 max-w-2xl" data-testid={promo ? "promo-form" : "message-form"}>
      <label className={label}>
        {promo ? "Course to promote" : "Send to"}
        <select
          name="audience"
          value={audience}
          onChange={(e) => { setAudience(e.target.value); setConfirming(false); setEdited(false); }}
          className={`${input} bg-white`}
          data-testid="audience"
        >
          {promo
            ? courses.map((c) => <option key={c.id} value={`not-enrolled:${c.id}`}>{c.title}</option>)
            : (
              <>
                {stalledCourse && <option value={`stalled:${stalledCourse.id}`}>Learners on “{stalledCourse.title}” who have gone quiet</option>}
                {canAcademy && <option value="academy">Everyone in the academy</option>}
                {courses.map((c) => <option key={c.id} value={`course:${c.id}`}>Learners on: {c.title}</option>)}
              </>
            )}
        </select>
        <span className="font-normal text-gray-500" data-testid="audience-count">
          {count === null ? "Counting…" : count.ok ? `${n} ${n === 1 ? "learner" : "learners"}${promo ? " who are not yet on this course" : ""} will receive this.` : count.error}
        </span>
        <span className="font-normal text-gray-500">
          {promo
            ? "Learners who have unsubscribed, and people who haven't verified their email, are left out."
            : canAcademy
              ? "Whole-academy emails skip learners who have unsubscribed. Learners who haven't verified their email are always left out."
              : "You can email the learners on your own courses."}
        </span>
      </label>

      <label className={label}>
        Subject
        <input name="subject" value={subject} onChange={(e) => { setSubject(e.target.value); setEdited(true); }} maxLength={MAX_SUBJECT} required className={input} data-testid="subject" />
      </label>
      <label className={label}>
        Message
        <textarea name="body" value={body} onChange={(e) => { setBody(e.target.value); setEdited(true); }} rows={9} maxLength={MAX_BODY} required className={input} data-testid="body" />
        <span className="font-normal text-gray-500">
          Each learner gets &ldquo;Hi &lt;first name&gt;,&rdquo; before your message and your name after it, plus an unsubscribe link{promo ? " and a button to the course page" : ""}. Plain text only. Replies come to you at {senderEmail}.
        </span>
      </label>

      {state?.error && <p role="alert" className="text-sm text-red-600" data-testid="msg-error">{state.error}</p>}
      {state?.info && <p role="status" className="text-sm text-emerald-700" data-testid="msg-info">{state.info}</p>}
      {state?.ok && state.sent !== undefined && (
        <p role="status" className="text-sm text-emerald-700" data-testid="msg-sent">
          Sent to {state.sent} of {state.recipients} learners{state.failed ? `; ${state.failed} could not be sent` : ""}.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" name="intent" value="test" disabled={pending || !subject.trim() || !body.trim()} className="rounded-md border border-gray-300 px-4 py-2 text-sm font-semibold" data-testid="send-test">
          Send a test to me
        </button>
        {!confirming ? (
          <button type="button" disabled={pending || !n || !subject.trim() || !body.trim()} onClick={() => setConfirming(true)} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold disabled:opacity-50" data-testid="send-review">
            Send to {n ?? "…"} {n === 1 ? "learner" : "learners"}
          </button>
        ) : (
          <span className="flex items-center gap-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm" data-testid="send-confirm">
            Send now to {n} {n === 1 ? "learner" : "learners"}? This can&apos;t be undone.
            <button type="submit" name="intent" value="send" disabled={pending} className="app-btn-primary rounded-md px-4 py-1.5 text-sm font-semibold" data-testid="send-now">
              {pending ? "Sending…" : "Yes, send"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="app-link text-sm" data-testid="send-cancel">Cancel</button>
          </span>
        )}
      </div>
    </form>
  );
}
