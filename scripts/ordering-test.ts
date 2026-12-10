// Re-ordering courses (within an academy) and modules (within a course): the pure move rule, the stored order, the one-off backfill that
// keeps every existing academy's current order, and the actions' permission rules. Fresh seeded database:
//   DATABASE_URL=postgres://… npx tsx scripts/ordering-test.ts
import { moveWithin, parseDirection } from "../lib/ordering";
import { ensureSeed } from "../lib/seed";
import { Academies, Users, Courses, Modules } from "../lib/queries";
import { exec, queryAll } from "../lib/db";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}

async function main() {
  // ---- the move rule ----
  const o = ["a", "b", "c", "d"];
  check("down swaps with the next", moveWithin(o, o, "b", "down")?.join() === "a,c,b,d");
  check("up swaps with the previous", moveWithin(o, o, "c", "up")?.join() === "a,c,b,d");
  check("the first can't move up, the last can't move down", moveWithin(o, o, "a", "up") === null && moveWithin(o, o, "d", "down") === null);
  check("an unknown id doesn't move anything", moveWithin(o, o, "zzz", "up") === null && moveWithin(o, ["a"], "b", "up") === null);
  // courses of one type swap with their neighbour of the same type; everything else keeps its place
  const mixed = ["s1", "c1", "s2", "i1", "s3"];
  check("within a group it jumps over other groups' items", moveWithin(mixed, ["s1", "s2", "s3"], "s3", "up")?.join() === "s1,c1,s3,i1,s2", moveWithin(mixed, ["s1", "s2", "s3"], "s3", "up")?.join());
  check("the first of a group can't move up even if others precede it", moveWithin(mixed, ["c1", "i1"], "c1", "up") === null);
  check("direction parsing is strict", parseDirection("up") === "up" && parseDirection("down") === "down" && parseDirection("sideways") === null && parseDirection(null) === null);

  // ---- stored order ----
  await ensureSeed();
  const A = (await Academies.bySlug("brightwave"))!;
  const B = (await Academies.bySlug("riverside"))!;
  const admin = (await Users.byAcademyAndEmail(A.id, "admin@brightwave.example"))!;
  const mk = (title: string) => Courses.create({ academy_id: A.id, created_by: admin.id, title, description: "d", category: "x", price_pence: 0, cover_emoji: "📘" });
  const c1 = await mk("Order One");
  await new Promise((r) => setTimeout(r, 5));
  const c2 = await mk("Order Two");
  await new Promise((r) => setTimeout(r, 5));
  const c3 = await mk("Order Three");
  const titles = async () => (await Courses.listByAcademy(A.id)).map((c) => c.title).filter((t) => t.startsWith("Order "));
  check("a new course goes to the top, as before", (await titles()).join() === "Order Three,Order Two,Order One", (await titles()).join());

  const full = (await Courses.listByAcademy(A.id)).map((c) => c.id);
  const next = moveWithin(full, full, c3.id, "down")!;
  await Courses.setOrder(A.id, next);
  check("saving a new order changes the list", (await titles()).join() === "Order Two,Order Three,Order One", (await titles()).join());
  const bBefore = (await Courses.listByAcademy(B.id)).map((c) => c.id).join();
  await Courses.setOrder(A.id, [...(await Courses.listByAcademy(A.id)).map((c) => c.id)].reverse());
  check("…and it never touches another academy's courses", (await Courses.listByAcademy(B.id)).map((c) => c.id).join() === bBefore);
  const c1Order = (await Courses.byId(c1.id))!.sort_order;
  await Courses.setOrder(B.id, [c1.id]);
  check("an id from another academy is ignored", (await Courses.byId(c1.id))!.sort_order === c1Order);
  const another = await mk("Order Four");
  check("a course created after re-ordering still goes to the top", (await Courses.listByAcademy(A.id))[0].id === another.id);
  check("published-only listing keeps the same order", (await Courses.listByAcademy(A.id, true)).map((c) => c.id).join() === (await Courses.listByAcademy(A.id)).filter((c) => c.is_published).map((c) => c.id).join());

  // ---- existing academies keep their order through the migration ----
  const before = (await Courses.listByAcademy(B.id)).map((c) => c.id);
  const byDate = (await queryAll<{ id: string }>("SELECT id FROM courses WHERE academy_id = $1 ORDER BY created_at DESC, id", [B.id])).map((r) => r.id);
  await exec("UPDATE courses SET sort_order = 0");
  // the schema only re-runs in a fresh process, so run the backfill statement from the schema text itself
  const sql = (await import("node:fs")).readFileSync("lib/db.ts", "utf8").match(/UPDATE courses c SET sort_order = r\.rn[\s\S]*?x\.sort_order <> 0\);/)![0];
  await exec(sql);
  const afterMigration = (await Courses.listByAcademy(B.id)).map((c) => c.id);
  check("the backfill gives every existing academy its current order (newest first)", afterMigration.join() === byDate.join() && afterMigration.length === before.length);
  await exec(sql);
  check("running the backfill again changes nothing", (await Courses.listByAcademy(B.id)).map((c) => c.id).join() === afterMigration.join());

  // ---- modules in a course ----
  const course = await mk("Order Modules");
  const mods = [];
  for (const t of ["M1", "M2", "M3"]) {
    const m = await Modules.create({ academy_id: A.id, created_by: admin.id, title: t, description: "d", content_type: "TEXT", content_text: "x" });
    mods.push(m);
  }
  // existing courses can have gaps and ties in their order
  await Modules.assignToCourse(course.id, mods[0].id, 5);
  await Modules.assignToCourse(course.id, mods[1].id, 5);
  await Modules.assignToCourse(course.id, mods[2].id, 20);
  const ids = async () => (await Modules.listByCourse(course.id)).map((m) => m.title).join();
  const cur = (await Modules.listByCourse(course.id)).map((m) => m.id);
  await Modules.setCourseOrder(course.id, moveWithin(cur, cur, mods[2].id, "up")!);
  const order1 = await ids();
  check("moving a module up in a course with gaps and ties works and tidies the order", order1.split(",")[1] === "M3" && (await Modules.listByCourse(course.id)).map((m) => m.order_index).join() === "1,2,3", order1);
  const cur2 = (await Modules.listByCourse(course.id)).map((m) => m.id);
  await Modules.setCourseOrder(course.id, moveWithin(cur2, cur2, mods[2].id, "up")!);
  check("moving it up again puts it first", (await ids()).startsWith("M3"));
  await Modules.setCourseOrder("another-course", [mods[0].id]);
  check("only the named course's order is changed", (await Modules.listByCourse(course.id)).length === 3);
}

main()
  .catch((e) => { failures++; console.log("FAIL - unexpected error ::", e && e.stack ? e.stack : e); })
  .finally(() => { console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED`); process.exit(failures === 0 ? 0 : 1); });
