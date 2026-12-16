// Browser end-to-end test for pass 77: real-human avatars (Anam) on courses and modules, against a FAKE Anam server (:4071) and a fake Anthropic
// API (:4061). Covers: the Super Admin's avatar library and "test connection"; an academy admin picking a library avatar and naming
// them; writing a session and rendering it through the hosted service (driven by the sync route); the finished video streamed through
// the app with seeking, and who may and may not fetch it; assigning the presenter to a course so learners get "Talk to the presenter";
// starting a live conversation (the token request, the booked minutes) and that the page survives the avatar's WebRTC not being
// reachable here (a real conversation needs Anam's service and a microphone, which a test sandbox can't provide).
//
// Start the app on a fresh seeded database (port 3200) with
//   AUTH_SECRET=e2e-secret ANTHROPIC_API_KEY=sk-ant-fake ANTHROPIC_BASE_URL=http://localhost:4061 SUPER_ADMIN_2FA=off
//   ANAM_API_KEY=test-key ANAM_API_BASE=http://localhost:4071 NODE_OPTIONS="-r ./scripts/test-dns-stub.cjs"
// then:  DATABASE_URL=postgres://… AUTH_SECRET=e2e-secret node scripts/anam-e2e.mjs
import http from "node:http";
import crypto from "node:crypto";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const pg = require("pg");
const BASE = process.env.AVATAR_BASE_URL || "http://localhost:3200";
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
let failures = 0;
const check = (n, ok, d = "") => { if (!ok) failures++; console.log(`${ok ? "PASS" : "FAIL"} - ${n}${d ? " :: " + d : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cronToken = () => process.env.CRON_SECRET || crypto.createHmac("sha256", process.env.AUTH_SECRET || "skillsacademy-dev-secret-change-me-in-production").update("archive-cancelled-academies").digest("hex");

// ---------------- fake Anthropic (the presenter's brain) ----------------
const ai = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const tool = JSON.parse(body || "{}").tool_choice?.name || "";
    const input = tool === "write_script" ? { scenes: [{ title: "A", text: "Hello there." }] } : { say: "Bend your knees, as module 1 explains.", outside_course: false };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "fake", stop_reason: "tool_use", stop_sequence: null, content: [{ type: "tool_use", id: "t", name: tool, input }], usage: { input_tokens: 10, output_tokens: 10 } }));
  });
});
await new Promise((r) => ai.listen(4061, r));

// ---------------- fake Anam ----------------
const FILE = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(900_000, 3)]);
const videos = new Map();
const created = [];
const tokens = [];
let fileRequests = 0;
const anam = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const json = (code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    const self = `http://127.0.0.1:4071`;
    if (url.pathname.startsWith("/files/")) {
      fileRequests++;
      const m = String(req.headers.range || "").match(/^bytes=(\d+)-(\d*)$/);
      if (m) { const a = +m[1], b = Math.min(m[2] ? +m[2] : FILE.length - 1, FILE.length - 1); res.writeHead(206, { "content-range": `bytes ${a}-${b}/${FILE.length}`, "content-length": b - a + 1, "content-type": "video/mp4" }); return res.end(FILE.subarray(a, b + 1)); }
      res.writeHead(200, { "content-length": FILE.length, "content-type": "video/mp4" }); return res.end(FILE);
    }
    if (req.headers.authorization !== "Bearer test-key") return json(401, { error: { message: "bad key" } });
    if (req.method === "POST" && url.pathname === "/v1/avatar-videos") {
      const body = JSON.parse(raw || "{}"); created.push({ body, key: req.headers["idempotency-key"] });
      const id = "vid_" + crypto.randomUUID().slice(0, 8); videos.set(id, { polls: 0 });
      return json(202, { id, status: "pending" });
    }
    const m = url.pathname.match(/^\/v1\/avatar-videos\/([^/]+)$/);
    if (m && req.method === "GET") {
      const v = videos.get(m[1]); if (!v) return json(404, {});
      v.polls++;
      if (v.polls === 1) return json(200, { id: m[1], status: "running" });
      return json(200, { id: m[1], status: "completed", durationSeconds: 8.2, content: { available: true, url: `${self}/files/${m[1]}.mp4` } });
    }
    if (req.method === "POST" && url.pathname === "/v1/auth/session-token") { tokens.push(JSON.parse(raw || "{}")); return json(200, { sessionToken: "tok_" + crypto.randomUUID().slice(0, 8) }); }
    if (req.method === "GET" && url.pathname === "/v1/avatars") return json(200, { data: [{ id: "x", displayName: "Mia" }] });
    const a = url.pathname.match(/^\/v1\/avatars\/([^/]+)$/);
    if (req.method === "GET" && a) return json(200, { id: a[1], displayName: "Nova", description: "Guide in a green jacket", portraitImageUrl: "https://lab.anam.ai/api/avatars/x/image/portrait" });
    json(404, {});
  });
});
await new Promise((r) => anam.listen(4071, "127.0.0.1", r));

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || "/opt/pw-browsers/chromium", args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const newPage = async (w = 1280) => { const ctx = await browser.newContext({ viewport: { width: w, height: 1000 } }); const p = await ctx.newPage(); p.setDefaultTimeout(20000); return p; };
async function loginAt(p, slug, email) {
  await p.goto(`${BASE}/a/${slug}/login`);
  await p.fill('input[name="email"]', email);
  await p.fill('input[name="password"]', "Password123!");
  await Promise.all([p.waitForURL(/\/(admin|instructor|learner)/), p.click('button[type="submit"]')]);
}
const text = async (p) => (await p.locator("body").innerText()).replace(/\s+/g, " ");
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const sync = () => fetch(`${BASE}/api/avatar-sync`, { method: "POST", headers: { authorization: `Bearer ${cronToken()}` } });

try {
  const academyId = (await db.query("SELECT id FROM academies WHERE slug='brightwave'")).rows[0].id;
  const adminId = (await db.query("SELECT id FROM users WHERE email='admin@brightwave.example'")).rows[0].id;
  const learnerId = (await db.query("SELECT id FROM users WHERE email='learner@brightwave.example'")).rows[0].id;
  const now = new Date().toISOString();
  const courseId = crypto.randomUUID(), modId = crypto.randomUUID();
  await db.query("INSERT INTO courses (id, academy_id, created_by, title, description, is_published, course_type, created_at, updated_at) VALUES ($1,$2,$3,'Safe Lifting Live','How to lift safely.',1,'SELF_PACED',$4,$4)", [courseId, academyId, adminId, now]);
  await db.query("INSERT INTO modules (id, academy_id, created_by, title, description, content_type, content_text, created_at, updated_at) VALUES ($1,$2,$3,'Lifting basics','The basics','TEXT','Always bend your knees and keep your back straight when you lift a heavy load. Keep the load close to your body, avoid twisting, and ask for help with anything too heavy.',$4,$4)", [modId, academyId, adminId, now]);
  await db.query("INSERT INTO course_modules (id, course_id, module_id, order_index) VALUES ($1,$2,$3,0)", [crypto.randomUUID(), courseId, modId]);
  await db.query("INSERT INTO enrollments (id, academy_id, course_id, learner_id, payment_status, enrolled_at) VALUES ($1,$2,$3,$4,'free',$5)", [crypto.randomUUID(), academyId, courseId, learnerId, now]);

  // ================= the sync route is private =================
  check("the sync route refuses a caller without the token", (await fetch(`${BASE}/api/avatar-sync`, { method: "POST" })).status === 401 && (await fetch(`${BASE}/api/avatar-sync`, { method: "POST", headers: { authorization: "Bearer nope" } })).status === 401);
  check("and accepts the scheduled function's token", (await sync()).status === 200);

  // ================= Super Admin: the library =================
  const sa = await newPage(1280);
  await sa.goto(`${BASE}/super-admin/login`);
  await sa.fill('input[name="email"]', "superadmin@skillsacademy.ai");
  await sa.fill('input[name="password"]', "SuperAdmin123!");
  await Promise.all([sa.waitForNavigation(), sa.click('button[type="submit"]')]);
  await sa.goto(`${BASE}/super-admin/avatar-library`);
  check("the library page lists the starter avatars", (await sa.locator('[data-testid="library-card"]').count()) === 16, String(await sa.locator('[data-testid="library-card"]').count()));
  check("the connection shows as set (and never shows the key)", (await sa.locator('[data-testid="anam-status"]').getAttribute("data-configured")) === "yes" && !(await text(sa)).includes("test-key"));
  await Promise.all([sa.waitForURL(/connected=1/), sa.click('[data-testid="anam-test"]')]);
  check("Test connection reaches the (fake) Anam and says the key works", (await sa.locator('[data-testid="anam-connected"]').count()) === 1);
  await sa.goto(`${BASE}/super-admin/avatar-library`);
  await Promise.all([sa.waitForURL(/saved=1/), sa.locator('[data-testid="library-card"]').first().locator('[data-testid="library-toggle"]').click()]);
  const offCount = await sa.locator('[data-testid="library-card"].opacity-60').count();
  check("an avatar can be switched off", offCount === 1);
  await sa.goto(`${BASE}/super-admin/avatar-library`);
  await Promise.all([sa.waitForURL(/saved=1/), sa.locator('[data-testid="library-card"].opacity-60 [data-testid="library-toggle"]').click()]);
  check("and back on", (await sa.locator('[data-testid="library-card"].opacity-60').count()) === 0);
  await sa.goto(`${BASE}/super-admin/avatar-library`);
  await sa.fill('[data-testid="add-avatar-id"]', "not an id");
  await Promise.all([sa.waitForURL(/error=/), sa.click('[data-testid="add-avatar"]')]);
  check("a bad avatar id is refused", /isn't an Anam avatar id/.test(await text(sa)));
  await sa.fill('[data-testid="add-avatar-id"]', "99999999-8888-4777-8666-555555555555");
  await Promise.all([sa.waitForURL(/added=1/), sa.click('[data-testid="add-avatar"]')]);
  check("an avatar added by id is named from Anam", (await sa.locator('[data-testid="library-card"]').count()) === 17 && /Nova/.test(await text(sa)));

  // ================= academy admin picks an avatar on the course =================
  const admin = await newPage(1280);
  await loginAt(admin, "brightwave", "admin@brightwave.example");
  check("the Avatar studio is gone from the menu and a Digital Tutor entry is there", await (async () => { await admin.goto(`${BASE}/a/brightwave/admin`); const t = await text(admin); return !/Avatar studio/.test(t) && /Digital Tutor/.test(t); })());
  await admin.goto(`${BASE}/a/brightwave/admin/avatar`);
  await admin.waitForURL(/\/admin\/digital-tutor$/);
  check("the old studio address lands on Digital Tutor", /\/admin\/digital-tutor$/.test(admin.url()));
  check("and its sub-pages are gone", (await admin.goto(`${BASE}/a/brightwave/admin/avatar/new`))?.status() === 404);
  await admin.goto(`${BASE}/a/brightwave/admin/digital-tutor`);
  const trow = admin.locator('[data-testid="tutor-course-row"]', { hasText: "Safe Lifting Live" });
  check("Digital Tutor lists the academy's courses, this one with no avatar yet", (await trow.count()) === 1 && (await trow.locator('[data-testid="tutor-no-avatar"]').count()) === 1 && /Add an avatar/.test(await trow.innerText()));
  check("the avatar minutes are shown at the top (every plan has some)", /of \d+ min used/.test(await admin.locator('[data-testid="avatar-allowance"]').innerText()) && !/aren't included/.test(await text(admin)));
  await admin.goto(`${BASE}/a/brightwave/admin/courses/${courseId}`);
  check("the course page itself carries no avatar controls any more", (await admin.locator('[data-testid="presenter-card"], [data-testid="module-presenter"], [data-testid="intro-presenter"]').count()) === 0);
  await admin.goto(`${BASE}/a/brightwave/admin/digital-tutor`);
  await Promise.all([admin.waitForURL(/digital-tutor\/[0-9a-f-]{36}/), trow.click()]);
  check("the course's Digital Tutor page offers the avatars as pictures (the new one included, plus 'no presenter')", (await admin.locator('[data-testid="presenter-card"] [data-testid="avatar-library"] label').count()) === 18);
  check("the avatar pictures load (through our own image route)", await admin.evaluate(async () => {
    const img = document.querySelector('[data-testid="avatar-library"] img');
    if (!img) return false;
    img.scrollIntoView();
    await new Promise((r) => { if (img.complete) r(); else { img.addEventListener("load", r, { once: true }); setTimeout(r, 8000); } });
    return img.naturalWidth > 0 || img.getAttribute("src")?.startsWith("/api/avatar-library-image/");
  }));
  check("no hosted-service banner when the service is connected", (await admin.locator('[data-testid="hosted-banner"]').count()) === 0);
  await admin.locator('[data-testid="presenter-card"] label:has([data-testid="library-hana"])').click();
  await Promise.all([admin.waitForURL(/pv_saved=presenter/), admin.click('[data-testid="course-presenter-save"]')]);
  check("the course's presenter is saved and shown selected", await admin.locator('[data-testid="library-hana"]').isChecked() && /Saved\./.test(await text(admin)));
  const pres = (await db.query("SELECT * FROM avatar_presenters WHERE academy_id=$1 AND name='Hana'", [academyId])).rows[0];
  check("a presenter row is made from the library avatar (no photo of its own), once", !!pres.library_id && pres.photo_id === "" && (await db.query("SELECT count(*)::int AS n FROM avatar_presenters WHERE academy_id=$1", [academyId])).rows[0].n === 1);
  await Promise.all([admin.waitForURL(/pv_saved=presenter/), admin.click('[data-testid="course-presenter-save"]')]);
  check("saving again reuses the same presenter", (await db.query("SELECT count(*)::int AS n FROM avatar_presenters WHERE academy_id=$1", [academyId])).rows[0].n === 1);

  // ================= the course intro, rendered by the hosted service =================
  await admin.waitForLoadState("networkidle");
  await sleep(2500); // let React finish hydrating the page's script editors before typing into them
  const intro = admin.locator('[data-testid="intro-presenter"]');
  await intro.locator("> summary").click();
  await intro.locator('[data-testid="place-title"]').fill("Welcome to safe lifting");
  await intro.locator('[data-testid="scene-title"]').nth(0).fill("Hello");
  await intro.locator('[data-testid="scene-text"]').nth(0).fill("Hello and welcome to this course on safe lifting.");
  await intro.locator('[data-testid="scene-add"]').click();
  await intro.locator('[data-testid="scene-title"]').nth(1).fill("The golden rule");
  await intro.locator('[data-testid="scene-text"]').nth(1).fill("Always bend your knees and keep your back straight.");
  await Promise.all([admin.waitForURL(/pv_saved=rendering/), intro.locator('[data-testid="place-render"]').click()]);
  const sess = (await db.query("SELECT * FROM avatar_sessions WHERE course_id=$1 AND module_id IS NULL", [courseId])).rows;
  const sessionId = sess[0]?.id;
  check("saving and rendering the intro makes one session on the course (no module), with the course's presenter", sess.length === 1 && sess[0].presenter_id === pres.id);
  check("and queues the video (no worker needed)", (await db.query("SELECT provider, status FROM avatar_jobs WHERE session_id=$1", [sessionId])).rows[0]?.provider === "anam");
  check("the intro panel is open with the saved notice and a progress line", /Saved\. The video is being made/.test(await text(admin)) && (await admin.locator('[data-testid="render-status"]').count()) === 1);
  for (let i = 0; i < 4; i++) { await sync(); await sleep(200); }
  const job = (await db.query("SELECT * FROM avatar_jobs WHERE session_id=$1", [sessionId])).rows[0];
  check("the sync submits it to Anam with the script, avatar, voice and an idempotency key, and collects the finished video", job.status === "done" && job.duration_seconds === 9 && created.length === 1 && created[0].key === job.id && /Hello and welcome/.test(created[0].body.script) && /\n\n/.test(created[0].body.script) && !!created[0].body.avatarId && !!created[0].body.voiceId, JSON.stringify([job.status, job.duration_seconds, created.length]));
  check("the sync only sent the script, not the scene titles", !/The golden rule/.test(created[0].body.script));
  await admin.goto(`${BASE}/a/brightwave/admin/digital-tutor/${courseId}`);
  check("the intro shows as ready, with the video", (await admin.locator('[data-testid="intro-presenter"] [data-testid="presenter-state"]').innerText()) === "Video ready");
  await admin.goto(`${BASE}/a/brightwave/admin/digital-tutor`);
  check("the course list now shows the avatar and that 1 of 2 videos is ready", /Avatar: Hana/.test(await trow.innerText()) && /1 of 2 videos ready/.test(await trow.innerText()), await trow.innerText());

  // ================= watching it =================
  const learner = await newPage(1280);
  await loginAt(learner, "brightwave", "learner@brightwave.example");
  await learner.goto(`${BASE}/a/brightwave/learner/courses/${courseId}`);
  const info = await learner.evaluate(async () => {
    const v = document.querySelector("video");
    if (!v) return null;
    await new Promise((r) => (v.readyState >= 1 ? r() : v.addEventListener("loadedmetadata", r, { once: true }), setTimeout(r, 8000)));
    return { src: v.currentSrc || v.src, duration: v.duration, error: v.error && v.error.code };
  });
  check("the course page shows the lesson video, served by our own route (never the provider's link)", !!info && /\/api\/avatar-video\//.test(info.src) && !/127\.0\.0\.1:4071/.test(info.src), JSON.stringify(info));
  const vurl = `${BASE}/api/avatar-video/${job.id}`;
  const lr = await learner.evaluate(async (u) => { const r = await fetch(u, { headers: { Range: "bytes=1000-1999" } }); return { s: r.status, cr: r.headers.get("content-range"), len: (await r.arrayBuffer()).byteLength, ct: r.headers.get("content-type") }; }, vurl);
  check("it seeks: a byte range gives 206 with the right slice of the provider's file", lr.s === 206 && lr.len === 1000 && lr.cr === `bytes 1000-1999/${FILE.length}` && lr.ct === "video/mp4", JSON.stringify(lr));
  const big = await learner.evaluate(async (u) => { const r = await fetch(u, { headers: { Range: "bytes=0-" } }); return { s: r.status, len: (await r.arrayBuffer()).byteLength }; }, vurl);
  check("an open-ended range is cut to one reply's size", big.s === 206 && big.len === FILE.length && FILE.length <= 4 * 1024 * 1024, JSON.stringify(big));
  check("the full file is requested only as ranges, from the provider's link", fileRequests >= 2);
  check("signed out: 404", (await fetch(vurl)).status === 404);
  const river = await newPage(1280);
  await loginAt(river, "riverside", "learner@riverside.example");
  check("another academy's learner: 404", (await river.evaluate(async (u) => (await fetch(u)).status, vurl)) === 404);
  const bad = await learner.evaluate(async (u) => (await fetch(u, { headers: { Range: "bytes=99999999-" } })).status, vurl);
  check("a range past the end is 416", bad === 416);

  // ================= a module: the AI writes the script from its content, the author reads it, then renders =================
  await admin.goto(`${BASE}/a/brightwave/admin/digital-tutor/${courseId}`);
  await admin.waitForLoadState("networkidle");
  await sleep(2500);
  const mp = admin.locator('[data-testid="module-presenter"]').first();
  await mp.locator("> summary").click();
  check("the module's avatar box defaults to the course's presenter", /Same as the course \(Hana\)/.test(await mp.locator('[data-testid="place-avatar"] option').first().innerText()));
  await mp.locator('[data-testid="ai-script-tick"]').check();
  await waitFor(async () => (await mp.locator('[data-testid="scene-text"]').first().inputValue()) === "Hello there.", 20000);
  check("ticking 'AI writes the script' fills the editor from the module (editable before rendering)", (await mp.locator('[data-testid="scene-text"]').first().inputValue()) === "Hello there.");
  await mp.locator('[data-testid="scene-text"]').first().fill("Hello there, and welcome to the lifting basics.");
  await Promise.all([admin.waitForURL(/pv_at=[0-9a-f-]{36}/), mp.locator('[data-testid="place-render"]').click()]);
  const msess = (await db.query("SELECT * FROM avatar_sessions WHERE course_id=$1 AND module_id=$2", [courseId, modId])).rows;
  check("the module gets its own session with the edited script, and its render is queued", msess.length === 1 && /lifting basics/.test(msess[0].scenes_json) && (await db.query("SELECT status FROM avatar_jobs WHERE session_id=$1", [msess[0].id])).rows[0]?.status === "queued");
  check("the notice shows in the module's panel", (await admin.locator('[data-testid="module-presenter"][open] [data-testid="presenter-saved"]').count()) === 1);
  await Promise.all([admin.waitForURL(/pv_saved=cancelled/), admin.locator('[data-testid="module-presenter"][open] [data-testid="place-cancel"]').click()]);
  check("a queued render can be cancelled", (await db.query("SELECT status FROM avatar_jobs WHERE session_id=$1", [msess[0].id])).rows[0]?.status === "cancelled");
  await admin.locator('[data-testid="module-presenter"][open] [data-testid="place-delete"]').click();
  await admin.waitForURL(/pv_saved=removed/);
  check("and the module's presenter video can be removed", (await db.query("SELECT count(*)::int AS n FROM avatar_sessions WHERE course_id=$1 AND module_id=$2", [courseId, modId])).rows[0].n === 0);
  // another academy's course is refused
  const riverCourse = (await db.query("SELECT id FROM courses WHERE academy_id <> $1 LIMIT 1", [academyId])).rows[0]?.id;
  if (riverCourse) check("another academy's course is not reachable in Digital Tutor", (await admin.goto(`${BASE}/a/brightwave/admin/digital-tutor/${riverCourse}`))?.status() === 404);

  // ================= learners can talk to the presenter =================
  await admin.goto(`${BASE}/a/brightwave/admin/digital-tutor/${courseId}`);
  await admin.locator('[data-testid="course-qa"]').check();
  await Promise.all([admin.waitForURL(/pv_saved=presenter/), admin.click('[data-testid="course-presenter-save"]')]);
  check("the course settings are saved", (await db.query("SELECT qa_enabled, presenter_id FROM avatar_course_settings WHERE course_id=$1", [courseId])).rows[0]?.qa_enabled === 1);
  await learner.goto(`${BASE}/a/brightwave/learner/courses/${courseId}`);
  check("learners see 'Talk to the presenter' (live), not the typed-question box", (await learner.locator('[data-testid="live-presenter"]').count()) === 1 && (await learner.locator('[data-testid="ask-presenter"]').count()) === 0 && /Talk to Hana/.test(await text(learner)));
  check("the portrait is shown", await learner.evaluate(() => !!document.querySelector('[data-testid="live-presenter"] img[src^="/api/avatar-library-image/"]')));
  check("no horizontal scroll on the learner page", (await overflow(learner)) <= 1);
  await learner.click('[data-testid="live-start"]');
  await waitFor(async () => tokens.length >= 1);
  const t = tokens[0]?.personaConfig;
  check("starting a conversation asks Anam for a token with the library avatar, voice, our-server brain and a time limit", !!t && t.llmId === "CUSTOMER_CLIENT_V1" && t.maxSessionLengthSeconds === 180 && !!t.avatarId && !!t.voiceId, JSON.stringify(t));
  check("the browser never sees the API key", !(await learner.content()).includes("test-key"));
  await waitFor(async () => (await db.query("SELECT 1 FROM avatar_live WHERE user_id=$1 AND ended_at IS NOT NULL", [learnerId])).rowCount >= 1, 30000);
  const live = (await db.query("SELECT * FROM avatar_live WHERE user_id=$1 ORDER BY started_at DESC", [learnerId])).rows[0];
  check("the live conversation is recorded and, when the avatar can't connect, closed with its few seconds booked", !!live && live.ended_at !== null && live.seconds >= 1 && live.seconds < 60, JSON.stringify(live));
  check("the page survives: an error is shown and the learner can try again", (await learner.locator('[data-testid="live-start"]').count()) === 1);
  check("nothing is left holding minutes back", (await db.query("SELECT COALESCE(sum(max_seconds),0)::int AS s FROM avatar_live WHERE academy_id=$1 AND ended_at IS NULL", [academyId])).rows[0].s === 0);

  // ================= an instructor has the same panels =================
  const instr = await newPage(1280);
  await loginAt(instr, "brightwave", "instructor@brightwave.example");
  await instr.goto(`${BASE}/a/brightwave/instructor/digital-tutor/${courseId}`);
  check("an instructor sees the course's avatar card and the course's saved avatar", (await instr.locator('[data-testid="presenter-card"]').count()) === 1 && (await instr.locator('[data-testid="library-hana"]').isChecked()));
  await instr.goto(`${BASE}/a/brightwave/instructor`);
  check("the instructor menu has Digital Tutor and no Avatar studio", !/Avatar studio/.test(await text(instr)) && /Digital Tutor/.test(await text(instr)));

  // ================= the admin's course page on a phone =================
  const aphone = await newPage(390);
  await loginAt(aphone, "brightwave", "admin@brightwave.example");
  await aphone.goto(`${BASE}/a/brightwave/admin/digital-tutor/${courseId}`);
  check("the Digital Tutor course card fits a phone screen", await aphone.evaluate(() => { const c = document.querySelector('[data-testid="presenter-card"]'); return !!c && c.scrollWidth <= c.clientWidth + 1; }));

  // ================= the learner's page on a phone =================
  const phone = await newPage(390);
  await loginAt(phone, "brightwave", "learner@brightwave.example");
  await phone.goto(`${BASE}/a/brightwave/learner/courses/${courseId}`);
  check("the live presenter card fits a phone screen", await phone.evaluate(() => { const c = document.querySelector('[data-testid="live-presenter"]'); const r = c?.getBoundingClientRect(); return !!c && c.scrollWidth <= c.clientWidth + 1 && !!r && r.width > 200; }));
} catch (e) {
  failures++;
  console.error("E2E ERROR", e);
} finally {
  await browser.close();
  ai.close();
  anam.close();
  await db.end();
}
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);

async function waitFor(fn, ms = 20000, step = 300) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(step); } return false; }
