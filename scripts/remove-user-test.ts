// Removing people. A learner with any history (enrolments, progress, forum posts, tutor conversations...) used to make the plain delete fail
// on a foreign key, so "Remove" ended in an error page. Also: an admin or instructor who made content is removed with that content handed over.
// A catalogue check fails if a new table that points at users is not covered by either removal.
//
//   DATABASE_URL=postgres://… npx tsx scripts/remove-user-test.ts
import crypto from "node:crypto";
import { ensureSeed } from "../lib/seed";
import { Academies, Users, Courses, Modules, Enrollments } from "../lib/queries";
import { exec, queryAll, queryOne, newId } from "../lib/db";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}
const count = async (sql: string, p: unknown[]) => (await queryOne<{ n: number }>(sql, p))?.n ?? 0;

async function main() {
  await ensureSeed();
  const bright = (await Academies.bySlug("brightwave"))!;
  const river = (await Academies.bySlug("riverside"))!;
  const admin = (await Users.byAcademyAndEmail(bright.id, "admin@brightwave.example"))!;
  const course = (await Courses.listByAcademy(bright.id))[0];
  const mod = (await Modules.listByCourse(course.id))[0] ?? (await Modules.listByAcademy(bright.id))[0];
  const now = new Date().toISOString();
  const mk = (role: "LEARNER" | "INSTRUCTOR" | "ACADEMY_ADMIN", tag: string) => Users.create({ academy_id: bright.id, role, name: `Rm ${tag}`, email: `rm-${tag}-${Date.now()}@brightwave.example`, password_hash: "x" });

  // ---- a learner with history
  const L = await mk("LEARNER", "learner");
  const other = await mk("LEARNER", "bystander");
  const enr = await Enrollments.create({ academy_id: bright.id, course_id: course.id, learner_id: L.id, payment_status: "paid" });
  await Enrollments.create({ academy_id: bright.id, course_id: course.id, learner_id: other.id, payment_status: "free" });
  await exec("INSERT INTO lesson_progress (id, module_id, learner_id, updated_at) VALUES ($1,$2,$3,$4)", [newId(), mod.id, L.id, now]);
  await exec("INSERT INTO forum_posts (id, module_id, author_id, body, created_at) VALUES ($1,$2,$3,'hello',$4)", [newId(), mod.id, L.id, now]);
  await exec("INSERT INTO forum_posts (id, module_id, author_id, body, created_at) VALUES ($1,$2,$3,'mine',$4)", [newId(), mod.id, other.id, now]);
  await exec("INSERT INTO payments (id, academy_id, learner_id, course_id, amount_pence, created_at) VALUES ($1,$2,$3,$4,1000,$5)", [newId(), bright.id, L.id, course.id, now]);
  await exec("INSERT INTO certificates (id, academy_id, course_id, learner_id, enrollment_id, certificate_number, pdf_path, issued_at) VALUES ($1,$2,$3,$4,$5,$6,'certs/x.pdf',$7)", [newId(), bright.id, course.id, L.id, enr.id, `RM-${crypto.randomUUID()}`, now]);
  await exec("INSERT INTO avatar_live (id, academy_id, course_id, user_id, presenter_id, max_seconds, started_at) VALUES ($1,$2,$3,$4,'p',180,$5)", [newId(), bright.id, course.id, L.id, now]).catch(() => {});

  let plain = "";
  try { await Users.remove(L.id); } catch (e) { plain = String(e); }
  check("the plain delete is refused by the database for a learner with history (the old bug)", /foreign key|violates/i.test(plain), plain.slice(0, 80));

  const files = await Users.removeLearner(L.id);
  check("removing the learner works and returns their certificate file to delete", files.includes("certs/x.pdf"), JSON.stringify(files));
  check("the learner is gone", !(await Users.byId(L.id)));
  const leftovers = (await Promise.all(["enrollments", "lesson_progress", "payments", "certificates", "quiz_attempts", "scorm_attempts", "choice_responses", "assignment_submissions"].map((t) => count(`SELECT count(*)::int AS n FROM ${t} WHERE learner_id = $1`, [L.id])))).reduce((a, b) => a + b, 0);
  check("none of their records remain", leftovers === 0 && (await count("SELECT count(*)::int AS n FROM forum_posts WHERE author_id = $1", [L.id])) === 0 && (await count("SELECT count(*)::int AS n FROM avatar_live WHERE user_id = $1", [L.id])) === 0);
  check("another learner's enrolment and forum post are untouched", (await count("SELECT count(*)::int AS n FROM enrollments WHERE learner_id = $1", [other.id])) === 1 && (await count("SELECT count(*)::int AS n FROM forum_posts WHERE author_id = $1", [other.id])) === 1);
  check("removeLearner never removes a staff account", await (async () => { const s = await mk("INSTRUCTOR", "staff"); await Users.removeLearner(s.id); const still = !!(await Users.byId(s.id)); await Users.remove(s.id); return still; })());

  // ---- an instructor / admin who made content
  for (const role of ["INSTRUCTOR", "ACADEMY_ADMIN"] as const) {
    const S = await mk(role, role.toLowerCase());
    const cid = newId(); const mid = newId();
    await exec("INSERT INTO courses (id, academy_id, created_by, title, description, is_published, course_type, created_at, updated_at) VALUES ($1,$2,$3,'Rm course','x',0,'SELF_PACED',$4,$4)", [cid, bright.id, S.id, now]);
    await exec("INSERT INTO modules (id, academy_id, created_by, title, description, content_type, created_at, updated_at) VALUES ($1,$2,$3,'Rm module','x','TEXT',$4,$4)", [mid, bright.id, S.id, now]);
    await Users.removeWithHandover(S.id, admin.id);
    check(`removing ${role === "INSTRUCTOR" ? "an instructor" : "an admin"} hands their course and module to the admin who removed them`, !(await Users.byId(S.id)) && (await Courses.byId(cid))?.created_by === admin.id && (await Modules.byId(mid))?.created_by === admin.id);
    await exec("DELETE FROM modules WHERE id=$1", [mid]); await exec("DELETE FROM courses WHERE id=$1", [cid]);
  }
  check("an unrelated academy's users are untouched", (await Users.listByAcademy(river.id, "LEARNER")).length > 0);

  // ---- every table that points at users is covered by one of the removals
  const fks = await queryAll<{ tbl: string; col: string; del: string }>(
    `SELECT cl.relname AS tbl, att.attname AS col, c.confdeltype::text AS del FROM pg_constraint c JOIN pg_class cl ON cl.oid = c.conrelid
       JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = c.conkey[1] WHERE c.contype = 'f' AND c.confrelid = 'users'::regclass`
  );
  const covered = new Set([
    "assignment_submissions.learner_id", "certificates.learner_id", "choice_responses.learner_id", "enrollments.learner_id", "forum_posts.author_id",
    "lesson_progress.learner_id", "payments.learner_id", "quiz_attempts.learner_id", "scorm_attempts.learner_id", // removeLearner
    "academy_integrations.connected_by", "ai_drafts.requested_by", "assignment_submissions.graded_by", "courses.created_by", "modules.created_by", "quizzes.created_by", // removeWithHandover
  ]);
  const missing = fks.filter((f) => f.del === "a" && !covered.has(`${f.tbl}.${f.col}`)).map((f) => `${f.tbl}.${f.col}`);
  check("every table that points at a user without a cascade is handled when someone is removed", missing.length === 0, missing.join(", "));

  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
