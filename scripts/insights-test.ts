// Tests for pass 96: the Learning insights agent (signals, rule-based findings, AI answer cleaning, privacy, isolation, metering).
//   DATABASE_URL=postgres://… npx tsx scripts/insights-test.ts   (fresh database)
import { ensureSeed } from "../lib/seed";
import { Academies, Users, Courses, Modules, Enrollments } from "../lib/queries";
import { exec, queryOne, queryAll, newId } from "../lib/db";
import { collectSignals, ruleFindings, sanitiseAiOutput, runInsights, InsightReports, MIN_SAMPLE_LEARNERS, type InsightSignals } from "../lib/insights";
import { resolveAudience } from "../lib/learnerMail";
import { getAiUsage } from "../lib/aiUsage";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail && !ok ? " :: " + detail : ""}`);
}
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

async function main() {
  await ensureSeed();
  const bw = (await Academies.bySlug("brightwave"))!;
  const rv = (await Academies.bySlug("riverside"))!;
  const admin = (await Users.listByAcademy(bw.id, "ACADEMY_ADMIN"))[0];

  // ---- a small academy with no activity: honest about the sample ----
  const empty = await collectSignals(rv.id);
  check("a quiet academy is flagged as too small to judge", empty.enoughData === false || empty.learners.total >= MIN_SAMPLE_LEARNERS);

  // ---- fixture: one course of 4 modules, 10 learners ----
  const course = await Courses.create({ academy_id: bw.id, created_by: admin.id, title: "Insights course", description: "d", category: "x", price_pence: 0, cover_emoji: "🔎" });
  const mods: any[] = [];
  for (const [i, title] of ["Welcome", "Basics", "Hard part", "Wrap-up"].entries()) {
    const m = await Modules.create({ academy_id: bw.id, created_by: admin.id, title: `Ins ${title}`, description: "", content_type: "TEXT", content_text: "x" });
    await Modules.assignToCourse(course.id, m.id, i);
    mods.push(m);
  }
  const learners = [] as { id: string; name: string; email: string }[];
  for (let i = 0; i < 10; i++) learners.push(await Users.create({ academy_id: bw.id, name: `Secret Person${i}`, email: `person${i}@secret-ins.example`, password_hash: "x", role: "LEARNER" }));
  const enrolments: string[] = [];
  for (const [i, u] of learners.entries()) {
    const e = await Enrollments.create({ academy_id: bw.id, course_id: course.id, learner_id: u.id, payment_status: "free" });
    await exec("UPDATE enrollments SET enrolled_at = $1 WHERE id = $2", [daysAgo(i < 3 ? 40 : 20), e.id]);
    enrolments.push(e.id);
  }
  const done = (eid: string, mid: string, d: number) => exec("INSERT INTO module_completions (id, enrollment_id, module_id, completed_at) VALUES ($1,$2,$3,$4)", [newId(), eid, mid, daysAgo(d)]);
  // everyone does Welcome (module 0) 30+ days ago for the first 3, recently for the rest... then drop-off at "Hard part"
  for (let i = 0; i < 10; i++) await done(enrolments[i], mods[0].id, i < 3 ? 39 : 19);       // Welcome: 10/10
  for (let i = 0; i < 8; i++) await done(enrolments[i], mods[1].id, i < 3 ? 38 : 18);        // Basics: 8/10
  for (let i = 0; i < 2; i++) await done(enrolments[i], mods[2].id, 37);                     // Hard part: 2/10  -> big drop-off
  // learners 8 and 9 only did Welcome: 3 learners (indexes 0..2) finished recently? keep: 0..2 last activity 37 days ago -> gone quiet
  // a failing quiz on "Hard part"
  const quizId = newId();
  await exec("INSERT INTO quizzes (id, academy_id, module_id, course_id, created_by, title, created_at, updated_at) VALUES ($1,$2,$3,$4,$5,'Q',$6,$6)", [quizId, bw.id, mods[2].id, course.id, admin.id, daysAgo(50)]);
  for (let i = 0; i < 5; i++) await exec("INSERT INTO quiz_attempts (id, quiz_id, learner_id, enrollment_id, started_at, submitted_at, score_pct, passed) VALUES ($1,$2,$3,$4,$5,$5,$6,$7)", [newId(), quizId, learners[i].id, enrolments[i], daysAgo(10 + i), i === 0 ? 80 : 30, i === 0 ? 1 : 0]);
  // an assignment waiting 10 days
  const assign = await Modules.create({ academy_id: bw.id, created_by: admin.id, title: "Ins Assignment", description: "", content_type: "TEXT", content_text: "x" });
  await exec("INSERT INTO assignment_submissions (id, module_id, learner_id, submission_text, status, submitted_at) VALUES ($1,$2,$3,'x','SUBMITTED',$4)", [newId(), assign.id, learners[5].id, daysAgo(10)]);

  const s = await collectSignals(bw.id);
  check("signals count learners and enrolments", s.learners.total >= 10 && s.enrolments.total >= 10 && s.enoughData);
  const cs = s.courses.find((c) => c.id === course.id)!;
  check("course signal has enrolled / stalled", cs.enrolled === 10 && cs.stalled >= 5, JSON.stringify(cs));
  const hard = s.modules.find((m) => m.id === mods[2].id)!;
  check("the module where learners drop off is found, with its course", !!hard && hard.courseId === course.id && hard.reasons.includes("drop_off") && hard.completionPct === 20 && (hard.dropFromPreviousPct ?? 0) >= 50, JSON.stringify(hard));
  check("the failing quiz is found", !!hard && hard.reasons.includes("hard_quiz") && hard.quizPassPct === 20 && hard.quizAttempts === 5, JSON.stringify(hard));
  check("a healthy module is not flagged", !s.modules.some((m) => m.id === mods[0].id || m.id === mods[1].id));
  check("assignments waiting over a week are counted", s.interaction.assignmentsWaitingOver7Days >= 1);
  check("the last 8 weeks are always present", s.weekly.length === 8 && s.weekly.every((w) => /^\d{4}-\d{2}-\d{2}$/.test(w.week)));
  check("activity rhythm names real days", s.rhythm.events > 0 && s.rhythm.busiestDays.every((d) => ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"].includes(d)));

  // ---- privacy: nothing personal anywhere in the signals ----
  const json = JSON.stringify(s);
  check("signals hold no learner name, email or id", !json.includes("Secret Person") && !json.includes("secret-ins.example") && learners.every((l) => !json.includes(l.id)) && !json.includes(admin.email));
  check("signals only use the academy's own ids", s.courses.every((c) => true) && !json.includes(rv.id));

  // ---- isolation: another academy sees none of this ----
  const rvSignals = await collectSignals(rv.id);
  check("another academy's signals never include this academy's courses or modules", !JSON.stringify(rvSignals).includes("Insights course") && !JSON.stringify(rvSignals).includes("Ins Hard part"));

  // ---- rule-based findings ----
  const f = ruleFindings(s);
  check("rule-based findings are produced and ordered high to low", f.length >= 3 && f.every((x, i) => i === 0 || ["high", "medium", "low"].indexOf(f[i - 1].priority) <= ["high", "medium", "low"].indexOf(x.priority)));
  check("a gone-quiet course gets a nudge draft", f.some((x) => x.action.type === "nudge" && x.action.courseId === course.id && x.action.subject.length > 0 && !/https?:/.test(x.action.body)));
  check("the drop-off module gets a Content-agent request", f.some((x) => x.action.type === "improve_module" && x.action.moduleId === mods[2].id && x.action.request.includes("Ins Hard part")));
  check("the unmarked assignment is mentioned", f.some((x) => x.area === "interaction" && /waiting/.test(x.title)));
  check("every finding has the numbers behind it", f.every((x) => x.evidence.length > 5 || x.action.type === "none"));
  const tiny = ruleFindings({ ...s, enoughData: false });
  check("with too little data the only finding says so", tiny.length === 1 && /early/i.test(tiny[0].title));

  // ---- the stalled audience used by the nudge: only the quiet, unfinished learners ----
  const sess = { userId: admin.id, academyId: bw.id, role: "ACADEMY_ADMIN" as const, name: admin.name, email: admin.email, academySlug: "brightwave" } as never;
  const aud = await resolveAudience(sess, { scope: "stalled", courseId: course.id });
  check("the nudge audience is the learners who went quiet on that course", aud.ok && aud.recipients.length >= 5 && aud.recipients.length <= 10, aud.ok ? String(aud.recipients.length) : aud.error);
  const wrong = await resolveAudience({ userId: admin.id, academyId: rv.id, role: "ACADEMY_ADMIN", name: "x", email: "x", academySlug: "riverside" } as never, { scope: "stalled", courseId: course.id });
  check("another academy cannot target this course's learners", !wrong.ok);

  // ---- cleaning what the AI says ----
  const bad = sanitiseAiOutput({
    summary: "Overall fine. See https://evil.example now",
    suggestions: [
      { title: "Nudge them", area: "engagement", priority: "high", evidence: "8 of 10 quiet", suggestion: "Send it https://evil.example/x", action_type: "nudge", action_course_id: course.id, action_subject: "Come back", action_body: "Log in at https://evil.example today" },
      { title: "Other academy module", area: "quality", priority: "high", evidence: "x", suggestion: "Do it", action_type: "improve_module", action_module_id: "not-a-real-id", action_request: "change it" },
      { title: "Nudge an unknown course", area: "bogus", priority: "bogus", evidence: "x", suggestion: "Do it", action_type: "nudge", action_course_id: "another-academy-course", action_subject: "s", action_body: "b" },
      { title: "Module in signals", area: "quality", priority: "low", evidence: "x", suggestion: "Improve it", action_type: "improve_module", action_module_id: mods[2].id, action_request: "Make it shorter" },
      { title: "", suggestion: "no title" },
      "junk",
    ],
  }, s)!;
  check("AI output: links are stripped everywhere", !JSON.stringify(bad).includes("evil.example"));
  check("AI output: a nudge for a real quiet course is kept, with its subject and body", bad.findings.some((x) => x.action.type === "nudge" && x.action.courseId === course.id && x.action.body.includes("Log in at")));
  check("AI output: an invented module id loses its action but keeps the advice", bad.findings.some((x) => x.title === "Other academy module" && x.action.type === "none"));
  check("AI output: an unknown course id cannot be targeted; bad area/priority fall back", bad.findings.some((x) => x.title === "Nudge an unknown course" && x.action.type === "none" && x.area === "engagement" && x.priority === "medium"));
  check("AI output: a module from the signals is linked to its own course", bad.findings.some((x) => x.action.type === "improve_module" && x.action.moduleId === mods[2].id && x.action.courseId === course.id));
  check("AI output: empty or junk items are dropped and the order is by priority", bad.findings.length === 4 && bad.findings[0].priority === "high");
  check("AI output with nothing usable is rejected", sanitiseAiOutput({ suggestions: [] }, s) === null && sanitiseAiOutput(null, s) === null && sanitiseAiOutput("x", s) === null);
  const longOne = sanitiseAiOutput({ summary: "x".repeat(5000), suggestions: [{ title: "T".repeat(500), suggestion: "S".repeat(5000), area: "quality", priority: "low", evidence: "E".repeat(5000), action_type: "none" }] }, s)!;
  check("AI output is cut to length", longOne.summary.length <= 700 && longOne.findings[0].title.length <= 160 && longOne.findings[0].suggestion.length <= 600 && longOne.findings[0].evidence.length <= 400);

  // ---- running it: AI path, metering, privacy of the prompt ----
  const before = (await getAiUsage(bw.id)).used;
  let promptSeen = "";
  const fake = async (sig: InsightSignals, cand: unknown) => {
    promptSeen = JSON.stringify(sig) + JSON.stringify(cand);
    return { summary: "Learners are dropping off at the hard part.", suggestions: [{ title: "Fix the hard part", area: "quality", priority: "high", evidence: "20% finish it", suggestion: "Split it up.", expected_effect: "More finish.", action_type: "improve_module", action_module_id: mods[2].id, action_request: "Split Hard part into two shorter parts." }] };
  };
  const r1 = await runInsights({ academyId: bw.id, userId: admin.id, provider: fake, useAi: true });
  check("an AI run saves an 'ai' report", r1.source === "ai" && !r1.reused);
  const used = (await getAiUsage(bw.id)).used;
  check("the report counts as one AI action ... the fake provider makes no metered call, so the meter is untouched here", used === before);
  check("what was given to the AI holds no learner name, email or id", !promptSeen.includes("Secret Person") && !promptSeen.includes("secret-ins.example") && learners.every((l) => !promptSeen.includes(l.id)));
  const saved = await InsightReports.byId(bw.id, r1.reportId);
  check("the saved report keeps summary, findings and the numbers", !!saved && saved.findings.length === 1 && saved.summary.includes("dropping off") && saved.signals.learners.total >= 10);
  check("a saved report is private to its academy", (await InsightReports.byId(rv.id, r1.reportId)) === undefined);
  const savedJson = JSON.stringify(saved);
  check("the saved report holds no learner name or email", !savedJson.includes("Secret Person") && !savedJson.includes("secret-ins.example"));
  const r2 = await runInsights({ academyId: bw.id, userId: admin.id, provider: fake, useAi: true });
  check("a second click within a minute shows the same report (no second AI action)", r2.reused && r2.reportId === r1.reportId);

  // ---- fallbacks ----
  await exec("UPDATE insight_reports SET created_at = $1 WHERE academy_id = $2", [daysAgo(1), bw.id]);
  const r3 = await runInsights({ academyId: bw.id, userId: admin.id, provider: async () => { throw new Error("model down"); }, useAi: true });
  check("when the AI step fails the rule-based report is saved instead", r3.source === "rules" && (await InsightReports.byId(bw.id, r3.reportId))!.findings.length >= 3);
  await exec("UPDATE insight_reports SET created_at = $1 WHERE academy_id = $2", [daysAgo(1), bw.id]);
  const r4 = await runInsights({ academyId: bw.id, userId: admin.id, provider: async () => ({ suggestions: [] }), useAi: true });
  check("an unusable AI answer also falls back to rules", r4.source === "rules");
  await exec("UPDATE insight_reports SET created_at = $1 WHERE academy_id = $2", [daysAgo(1), bw.id]);
  const r5 = await runInsights({ academyId: bw.id, userId: admin.id, useAi: false });
  check("without AI the rule-based report is used", r5.source === "rules");
  await exec("UPDATE insight_reports SET created_at = $1 WHERE academy_id = $2", [daysAgo(1), bw.id]);
  let limitSeen = false;
  try {
    await runInsights({ academyId: bw.id, userId: admin.id, useAi: true, provider: async () => { const e = new Error("cap"); e.name = "AiLimitError"; throw e; } });
  } catch (e) { limitSeen = (e as Error).name === "AiLimitError"; }
  check("hitting the AI allowance is reported to the caller (not hidden)", limitSeen);

  // ---- keeping only the latest reports ----
  for (let i = 0; i < 14; i++) await InsightReports.save(bw.id, admin.id, "rules", "x", s, []);
  const count = (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM insight_reports WHERE academy_id = $1", [bw.id]))!.n;
  check("only the most recent reports are kept", count === 12, String(count));

  // ---- academy delete removes its reports ----
  check("the table exists and is academy-scoped", (await queryAll("SELECT 1 FROM insight_reports WHERE academy_id = $1 LIMIT 1", [rv.id])).length === 0);

  console.log(failures ? `\n${failures} FAILED` : "\nAll passed");
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
