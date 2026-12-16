// Tests for pass 77: real-human avatars from the hosted avatar service (Anam). Runs against a FAKE Anam server (no key, no network) that
// follows the documented request/response shapes: POST/GET /v1/avatar-videos (with the Idempotency-Key), POST /v1/auth/session-token,
// GET /v1/avatars. Covers the pure rules, the avatar library, rendering a lesson through the queue and the sync, failures and "busy"
// handling, the live conversation rules and their minutes, and that a worker never picks up a hosted job.
//
//   DATABASE_URL=postgres://… UPLOAD_DIR=/tmp/av-uploads npx tsx scripts/anam-test.ts
import http from "node:http";
import type { AddressInfo } from "node:net";
import { ensureSeed } from "../lib/seed";
import { Academies, Courses, Enrollments, Users } from "../lib/queries";
import { exec, queryAll, queryOne, newId } from "../lib/db";
import {
  ANAM_SCRIPT_MAX, LIVE_DAILY_SESSIONS, LIVE_MAX_SECONDS, LIVE_QUESTIONS_PER_SESSION, allowedPortraitUrl, anamScript, cleanProviderId, estimateSceneTimes,
  avatarMinutesForAcademy, avatarMinutesForPlan, pickLibraryVoice, readVoiceMap, type Scene,
} from "../lib/avatarRules";
import { Anam, AnamError, anamConfigured } from "../lib/anamApi";
import { Library, defaultVoices } from "../lib/avatarLibrary";
import { avatarAllowance, CourseAvatar, Jobs, Live, Presenters, Sessions } from "../lib/avatarStore";
import { cancelSessionRender, queueAnswerClip, queueSessionRender } from "../lib/avatarService";
import { advanceAnamJobs } from "../lib/avatarAnam";
import { answerLiveQuestion, livePresenterFor, settleStaleLive, startLive } from "../lib/avatarLive";
import type { Asker } from "../lib/avatarAi";

export {};
let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}

// ---------------------------------------------------------------- the fake Anam
const FILE = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(300_000, 7)]);
interface FakeVideo { id: string; polls: number; script: string; avatarId: string; voiceId: string; key: string; mode: "ok" | "fail" }
const fake = {
  videos: new Map<string, FakeVideo>(),
  byKey: new Map<string, string>(),
  createBodies: [] as Record<string, unknown>[],
  createHeaders: [] as Record<string, string | string[] | undefined>[],
  tokenBodies: [] as Record<string, unknown>[],
  authSeen: [] as string[],
  createStatus: 202 as number,
  createBusyCount: 0,
  nextMode: "ok" as "ok" | "fail",
  durationSeconds: 61.4,
  fileHits: 0,
};
function startFake(): Promise<{ base: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const json = (code: number, body: unknown) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      if (url.pathname.startsWith("/files/")) {
        fake.fileHits++;
        const range = String(req.headers.range ?? "").match(/^bytes=(\d+)-(\d*)$/);
        if (req.method === "HEAD") { res.writeHead(200, { "Content-Length": FILE.length, "Accept-Ranges": "bytes" }); return res.end(); }
        if (range) {
          const a = Number(range[1]), b = Math.min(range[2] ? Number(range[2]) : FILE.length - 1, FILE.length - 1);
          res.writeHead(206, { "Content-Range": `bytes ${a}-${b}/${FILE.length}`, "Content-Length": b - a + 1, "Content-Type": "video/mp4" });
          return res.end(FILE.subarray(a, b + 1));
        }
        res.writeHead(200, { "Content-Length": FILE.length, "Content-Type": "video/mp4" });
        return res.end(FILE);
      }
      fake.authSeen.push(String(req.headers.authorization ?? ""));
      if (String(req.headers.authorization) !== "Bearer test-key") return json(401, { error: { message: "Invalid API key", code: "unauthorized" } });
      if (req.method === "POST" && url.pathname === "/v1/avatar-videos") {
        const body = JSON.parse(raw || "{}");
        fake.createBodies.push(body);
        fake.createHeaders.push(req.headers);
        if (fake.createBusyCount > 0) { fake.createBusyCount--; return json(429, { error: { message: "All concurrent slots are in use", code: "concurrency_limit" } }); }
        if (fake.createStatus !== 202) return json(fake.createStatus, { error: { message: "Bad avatar", code: "invalid_request" } });
        const key = String(req.headers["idempotency-key"] ?? "");
        const existing = key && fake.byKey.get(key);
        if (existing) return json(202, { id: existing, status: "pending" });
        const id = `vid_${newId().slice(0, 8)}`;
        fake.videos.set(id, { id, polls: 0, script: body.script, avatarId: body.avatarId, voiceId: body.voiceId, key, mode: fake.nextMode });
        if (key) fake.byKey.set(key, id);
        return json(202, { id, status: "pending", content: { available: false } });
      }
      const m = url.pathname.match(/^\/v1\/avatar-videos\/([^/]+)(\/cancel)?$/);
      if (m && req.method === "GET") {
        const v = fake.videos.get(m[1]);
        if (!v) return json(404, { error: { message: "not found" } });
        v.polls++;
        if (v.polls === 1) return json(200, { id: v.id, status: "running" });
        if (v.mode === "fail") return json(200, { id: v.id, status: "failed", failure: { code: "tts_error", message: "The voice could not speak this script.", retryable: false } });
        if (v.polls === 2) return json(200, { id: v.id, status: "finalizing" });
        return json(200, { id: v.id, status: "completed", durationSeconds: fake.durationSeconds, content: { available: true, url: `${base}/files/${v.id}.mp4`, expiresAt: new Date(Date.now() + 3_600_000).toISOString() } });
      }
      if (m && m[2] && req.method === "POST") return json(200, { id: m[1], status: "cancelled" });
      if (req.method === "POST" && url.pathname === "/v1/auth/session-token") {
        fake.tokenBodies.push(JSON.parse(raw || "{}"));
        return json(200, { sessionToken: "tok_" + newId().slice(0, 10) });
      }
      if (req.method === "GET" && url.pathname === "/v1/avatars") return json(200, { data: [{ id: "edf6fdcb-acab-44b8-b974-ded72665ee26", displayName: "Mia" }] });
      const a = url.pathname.match(/^\/v1\/avatars\/([^/]+)$/);
      if (req.method === "GET" && a) return json(200, { id: a[1], displayName: "Nova", description: "A friendly guide in a green jacket", portraitImageUrl: "https://lab.anam.ai/api/avatars/x/image/portrait" });
      json(404, { error: { message: "no route" } });
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() })));
}

const sc = (): Scene[] => [
  { title: "Welcome", text: "Welcome to the course. Today we cover safe lifting and why it matters." },
  { title: "The method", text: "Bend your knees, keep your back straight, and hold the load close to your body." },
];

async function main() {
  // =============================== pure rules ===============================
  check("anamScript: scene texts one after another, blank line between, titles not spoken", anamScript(sc()) === `${sc()[0].text}\n\n${sc()[1].text}`);
  check("anamScript strips markdown and is capped", anamScript([{ title: "t", text: "**Hi**" }]) === "Hi" && anamScript([{ title: "t", text: "x".repeat(30_000) }]).length === ANAM_SCRIPT_MAX);
  const times = estimateSceneTimes(sc(), 60);
  check("estimateSceneTimes: one pair per scene, in order, covering the whole video", times.length === 2 && times[0].start === 0 && times[1].end === 60 && times[0].end === times[1].start, JSON.stringify(times));
  check("estimateSceneTimes: a longer scene gets more of the time", (() => { const t = estimateSceneTimes([{ title: "a", text: "x".repeat(100) }, { title: "b", text: "y".repeat(300) }], 40); return t[0].end === 10 && t[1].end === 40; })());
  check("pickLibraryVoice: the language's voice, English as fallback, empty if none", pickLibraryVoice({ en: "e", fr: "f" }, "fr") === "f" && pickLibraryVoice({ en: "e" }, "de") === "e" && pickLibraryVoice({}, "en") === "" && pickLibraryVoice({ en: "e" }, "FR-ca") === "e");
  check("readVoiceMap keeps only known languages and good ids", JSON.stringify(readVoiceMap('{"en":"a1","xx":"b","fr":"bad id!","de":"d2"}')) === '{"en":"a1","de":"d2"}' && Object.keys(readVoiceMap("{{")).length === 0);
  check("cleanProviderId accepts a UUID only", cleanProviderId("EDF6FDCB-ACAB-44B8-B974-DED72665EE26") === "edf6fdcb-acab-44b8-b974-ded72665ee26" && cleanProviderId("not-an-id") === "" && cleanProviderId("x'; drop table") === "");
  check("allowedPortraitUrl: https on the provider's hosts only", allowedPortraitUrl("https://lab.anam.ai/api/avatars/x/image/portrait") !== "" && allowedPortraitUrl("https://x.public.blob.vercel-storage.com/a.webp") !== "" && allowedPortraitUrl("http://lab.anam.ai/x") === "" && allowedPortraitUrl("https://evil.example/x.png") === "" && allowedPortraitUrl("https://lab.anam.ai.evil.example/x") === "" && allowedPortraitUrl("javascript:alert(1)") === "");
  const e429 = new AnamError("x", 429), e500 = new AnamError("x", 500), e400 = new AnamError("x", 400, "invalid_request"), eNet = new AnamError("x", 0, "network");
  check("AnamError: busy and transient classification", e429.busy && e429.transient && e500.transient && !e500.busy && !e400.transient && eNet.transient);

  // =============================== the client ===============================
  const srv = await startFake();
  process.env.UPLOAD_DIR = process.env.UPLOAD_DIR || "/tmp/av-uploads";
  delete process.env.ANAM_API_KEY;
  process.env.ANAM_API_BASE = srv.base;
  check("not configured without a key", !anamConfigured());
  check("calls fail with a clear error when there is no key", await Anam.listAvatars(1).then(() => false, (e) => e instanceof AnamError && e.code === "not_configured"));
  process.env.ANAM_API_KEY = "test-key";
  check("configured with a key", anamConfigured());
  check("listAvatars works with the key (bearer auth)", (await Anam.listAvatars(1)).data?.[0]?.displayName === "Mia" && fake.authSeen.at(-1) === "Bearer test-key");
  process.env.ANAM_API_KEY = "wrong";
  check("a wrong key is a 401 AnamError that never echoes the key", await Anam.listAvatars(1).then(() => false, (e) => e instanceof AnamError && e.status === 401 && !String(e.message).includes("wrong")));
  process.env.ANAM_API_KEY = "test-key";

  // =============================== the library ===============================
  await ensureSeed();
  const bright = (await Academies.bySlug("brightwave"))!;
  const river = (await Academies.bySlug("riverside"))!;
  await exec("DELETE FROM avatar_library");
  await exec("DELETE FROM platform_settings WHERE key = 'avatar_library_seeded'");
  const lib = await Library.list(true);
  check("the library is filled with the starter avatars the first time", lib.length === 16, String(lib.length));
  check("every starter avatar has a portrait on the provider's host and a voice for each language", lib.every((a) => allowedPortraitUrl(a.image_url) && ["en", "fr", "es", "de", "pt"].every((l) => !!Library.voices(a)[l])));
  check("the starter set has both women and men, with distinct English voices", new Set(lib.map((a) => a.gender)).size === 2 && new Set(lib.map((a) => Library.voices(a).en)).size >= 4);
  check("reading again doesn't re-seed", (await Library.list(true)).length === 16);
  const mia = lib.find((a) => a.name === "Mia")!;
  await Library.setActive(mia.id, false);
  check("a switched-off avatar disappears for academies but stays for the owner", !(await Library.list(true)).some((a) => a.id === mia.id) && (await Library.list(false)).some((a) => a.id === mia.id));
  await Library.setActive(mia.id, true);
  check("switching it back on", (await Library.list(true)).some((a) => a.id === mia.id));
  const before = (await Library.list(false)).map((a) => a.name);
  await Library.move(before.length ? (await Library.list(false))[1].id : "", -1);
  const after = (await Library.list(false)).map((a) => a.name);
  check("moving an avatar earlier swaps it with the one before", after[0] === before[1] && after[1] === before[0]);
  const newPid = "11111111-2222-4333-8444-555555555555";
  const added = await Library.add({ providerAvatarId: newPid, name: "Nova", description: "<b>Green</b> jacket", gender: "female", imageUrl: "https://evil.example/x.png", voices: defaultVoices("female") });
  check("adding by id: stored, portrait falls back to the provider's own host when the URL isn't allowed, markup stripped", added.provider_avatar_id === newPid && allowedPortraitUrl(added.image_url) !== "" && !added.description.includes("<"), added.image_url);
  check("adding the same id twice returns the one avatar", (await Library.add({ providerAvatarId: newPid, name: "Other", description: "", gender: "male", imageUrl: "", voices: {} })).id === added.id);
  check("a bad id is refused", await Library.add({ providerAvatarId: "nope", name: "x", description: "", gender: "male", imageUrl: "", voices: {} }).then(() => false, () => true));

  // =============================== a presenter and a session ===============================
  const courses = await Courses.listByAcademy(bright.id);
  const paidCourse = await queryOne<{ course_id: string }>("SELECT course_id FROM enrollments WHERE academy_id = $1 AND payment_status <> 'unpaid' LIMIT 1", [bright.id]);
  const course = courses.find((c) => c.id === paidCourse?.course_id) ?? courses[0];
  const hana = (await Library.list(true)).find((a) => a.name === "Hana")!;
  const pres = await Presenters.create({ academyId: bright.id, name: "Hana", photoId: "", voice: "", libraryId: hana.id, createdBy: null });
  check("a library presenter has no photo and points at the avatar", pres.library_id === hana.id && pres.photo_id === "");
  const session = await Sessions.create({ academyId: bright.id, title: "Intro", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null, createdBy: null });

  delete process.env.ANAM_API_KEY;
  const offline = await queueSessionRender(session, null);
  check("without a key a render is refused with a clear reason", !offline.ok && /aren't switched on/.test((offline as { error: string }).error));
  process.env.ANAM_API_KEY = "test-key";

  const reserved0 = (await avatarAllowance(bright.id)).reservedSeconds;
  const q1 = await queueSessionRender(session, null);
  if (!q1.ok) throw new Error("queue failed: " + q1.error);
  check("a render of a library presenter is queued for the hosted service with its avatar and the academy language's voice", q1.job.provider === "anam" && q1.job.provider_avatar === hana.provider_avatar_id && q1.job.provider_voice === Library.voices(hana).en && q1.job.language === "en", JSON.stringify([q1.job.provider, q1.job.provider_voice]));
  check("asking again returns the same job (no double render)", (await queueSessionRender((await Sessions.byId(session.id))!, null)) .ok && ((await queueSessionRender((await Sessions.byId(session.id))!, null)) as { job: { id: string } }).job.id === q1.job.id);
  check("a worker never claims a hosted job", (await Jobs.claimNext()) === undefined || (await Jobs.claimNext())?.provider === "worker");
  check("the session shows as waiting", (await Sessions.view(session.id))!.state === "waiting");
  check("the minutes are held back while it's in flight", (await avatarAllowance(bright.id)).reservedSeconds >= reserved0 + q1.job.est_seconds);

  // first pass: submitted
  fake.createBusyCount = 1;
  await advanceAnamJobs(50);
  let j = (await Jobs.byId(q1.job.id))!;
  check("when the provider has no free slot the job stays queued, waiting for a slot", j.status === "queued" && j.stage === "waiting for a free slot" && !j.provider_ref, JSON.stringify([j.status, j.stage]));
  await advanceAnamJobs(50);
  j = (await Jobs.byId(q1.job.id))!;
  const body = fake.createBodies.at(-1)!;
  check("then it's submitted: claimed, with the provider's id", j.status === "claimed" && !!j.provider_ref && j.attempts === 1, JSON.stringify([j.status, j.provider_ref]));
  check("the request carries the script, avatar and voice", body.script === anamScript(sc()) && body.avatarId === hana.provider_avatar_id && body.voiceId === Library.voices(hana).en && body.languageCode === "en");
  check("the idempotency key is the job id, and the key is the bearer", fake.createHeaders.at(-1)!["idempotency-key"] === q1.job.id && fake.authSeen.at(-1) === "Bearer test-key");
  check("the session shows as rendering", (await Sessions.view(session.id))!.state === "rendering");
  // a second caller racing in doesn't submit again
  const submitsBefore = fake.createBodies.length;
  await Promise.all([advanceAnamJobs(50), advanceAnamJobs(50)]);
  check("two syncs at once never submit a job twice", fake.createBodies.length === submitsBefore);
  // poll through to completion (the fake needs three polls)
  for (let i = 0; i < 4; i++) await advanceAnamJobs(50);
  j = (await Jobs.byId(q1.job.id))!;
  check("when the provider finishes the job is done with its real length and size", j.status === "done" && j.duration_seconds === 62 && j.video_bytes === FILE.length, JSON.stringify([j.status, j.duration_seconds, j.video_bytes]));
  const view = (await Sessions.view(session.id))!;
  check("the session is ready, linked to the video, with one time pair per scene", view.state === "ready" && view.video_job_id === q1.job.id && view.scene_times.length === 2 && view.scene_times[1].end === 62, JSON.stringify(view.scene_times));
  check("the minutes are booked once (and no longer held back)", (await queryOne<{ n: number; s: string }>("SELECT count(*)::int AS n, COALESCE(sum(seconds),0) AS s FROM avatar_usage WHERE job_id = $1", [q1.job.id]))!.n === 1 && (await avatarAllowance(bright.id)).reservedSeconds === reserved0);
  await advanceAnamJobs(50);
  check("syncing again changes nothing", (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM avatar_usage WHERE job_id = $1", [q1.job.id]))!.n === 1);
  check("not stale yet", !view.stale);
  await Sessions.update(session.id, { title: "Intro", scenes: [{ title: "x", text: "A different script entirely." }], presenterId: pres.id, courseId: course.id, moduleId: null });
  check("changing the words makes the video stale", (await Sessions.view(session.id))!.stale);
  await Sessions.update(session.id, { title: "Intro", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null });
  const kate = (await Library.list(true)).find((a) => a.name === "Simon")!;
  await Presenters.update(pres.id, { name: "Hana", photoId: "", voice: "", libraryId: kate.id });
  check("choosing a different avatar makes the video stale", (await Sessions.view(session.id))!.stale);
  await Presenters.update(pres.id, { name: "Hana", photoId: "", voice: "", libraryId: hana.id });
  check("choosing the original avatar back makes it current again", !(await Sessions.view(session.id))!.stale);

  // failure from the provider
  fake.nextMode = "fail";
  const s2 = await Sessions.create({ academyId: bright.id, title: "Second", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null, createdBy: null });
  const q2 = await queueSessionRender(s2, null);
  if (!q2.ok) throw new Error(q2.error);
  for (let i = 0; i < 4; i++) await advanceAnamJobs(50);
  j = (await Jobs.byId(q2.job.id))!;
  check("a render the provider fails is failed with its own message", j.status === "failed" && /voice could not speak/.test(j.error ?? ""), JSON.stringify([j.status, j.error]));
  check("the session shows as failed and nothing is booked", (await Sessions.view(s2.id))!.state === "failed" && (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM avatar_usage WHERE job_id = $1", [q2.job.id]))!.n === 0);
  fake.nextMode = "ok";

  // rejected request: not retried
  fake.createStatus = 400;
  const s3 = await Sessions.create({ academyId: bright.id, title: "Third", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null, createdBy: null });
  const q3 = await queueSessionRender(s3, null);
  if (!q3.ok) throw new Error(q3.error);
  await advanceAnamJobs(50);
  j = (await Jobs.byId(q3.job.id))!;
  check("a request the provider rejects fails the job rather than retrying forever", j.status === "failed" && /Bad avatar/.test(j.error ?? ""), JSON.stringify([j.status, j.error]));
  fake.createStatus = 202;

  // wrong key
  process.env.ANAM_API_KEY = "wrong";
  const s4 = await Sessions.create({ academyId: bright.id, title: "Fourth", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null, createdBy: null });
  const q4 = await queueSessionRender(s4, null);
  if (!q4.ok) throw new Error(q4.error);
  await advanceAnamJobs(50);
  j = (await Jobs.byId(q4.job.id))!;
  check("a rejected key fails the job with advice for the platform owner, not the key", j.status === "failed" && /platform owner/.test(j.error ?? "") && !(j.error ?? "").includes("wrong"), j.error ?? "");
  process.env.ANAM_API_KEY = "test-key";

  // cancelling
  const s5 = await Sessions.create({ academyId: bright.id, title: "Fifth", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null, createdBy: null });
  const q5 = await queueSessionRender(s5, null);
  if (!q5.ok) throw new Error(q5.error);
  await advanceAnamJobs(50);
  await cancelSessionRender((await Sessions.byId(s5.id))!);
  check("cancelling a render in flight cancels the job", (await Jobs.byId(q5.job.id))!.status === "cancelled" && (await Sessions.byId(s5.id))!.render_job_id === null);

  // an interrupted submit (claimed, never got an id) is picked up again
  const s6 = await Sessions.create({ academyId: bright.id, title: "Sixth", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null, createdBy: null });
  const q6 = await queueSessionRender(s6, null);
  if (!q6.ok) throw new Error(q6.error);
  await exec("UPDATE avatar_jobs SET status = 'claimed', claimed_at = $1, provider_ref = NULL WHERE id = $2", [new Date(Date.now() - 10 * 60_000).toISOString(), q6.job.id]);
  await advanceAnamJobs(50);
  check("a job interrupted between claiming and submitting goes back in the queue", (await Jobs.byId(q6.job.id))!.status === "queued");
  await advanceAnamJobs(50);
  check("and is then submitted", (await Jobs.byId(q6.job.id))!.status === "claimed" && !!(await Jobs.byId(q6.job.id))!.provider_ref);

  // a render too slow is given up on
  await exec("UPDATE avatar_jobs SET claimed_at = $1 WHERE id = $2", [new Date(Date.now() - 60 * 60_000).toISOString(), q6.job.id]);
  await advanceAnamJobs(50);
  check("a render that takes far too long is failed", (await Jobs.byId(q6.job.id))!.status === "failed" && /too long/.test((await Jobs.byId(q6.job.id))!.error ?? ""));

  // a library presenter doesn't make answer clips
  const clip = await queueAnswerClip({ academyId: bright.id, courseId: course.id, userId: "u", presenter: (await Presenters.byId(pres.id))!, question: "q", answer: "a" });
  check("a library presenter answers live, never with a clip", !clip.ok && /live/.test((clip as { error: string }).error));

  // other academies can't use the presenter
  const other = await Sessions.create({ academyId: river.id, title: "Other", scenes: sc(), presenterId: pres.id, courseId: null, moduleId: null, createdBy: null });
  check("another academy's session can't use this academy's presenter", !(await queueSessionRender(other, null)).ok);

  // an avatar switched off stops new renders
  await Library.setActive(hana.id, false);
  const s7 = await Sessions.create({ academyId: bright.id, title: "Seventh", scenes: sc(), presenterId: pres.id, courseId: course.id, moduleId: null, createdBy: null });
  check("a switched-off avatar can't render new videos", !(await queueSessionRender(s7, null)).ok);
  await Library.setActive(hana.id, true);

  // =============================== live conversations ===============================
  const learner = await queryOne<{ learner_id: string }>("SELECT learner_id FROM enrollments WHERE course_id = $1 AND payment_status <> 'unpaid' LIMIT 1", [course.id]);
  const stranger = await Users.create({ academy_id: bright.id, role: "LEARNER", name: "Not Enrolled", email: `ne-${newId().slice(0, 8)}@example.test`, password_hash: "x", email_verified: true });
  const notEnrolled = { id: stranger.id };
  if (!learner) throw new Error("seed has no enrolled learner");
  const L = learner.learner_id;
  await exec("DELETE FROM avatar_live");
  const go = (userId = L) => startLive({ academyId: bright.id, courseId: course.id, userId });

  const noQa = await go();
  check("no live conversation until the course has the presenter and questions switched on", !noQa.ok && /aren't switched on/.test((noQa as { error: string }).error));
  await CourseAvatar.save(course.id, bright.id, pres.id, true);
  check("the course's live presenter is found", !!(await livePresenterFor(bright.id, course.id)));
  const nope = await go(notEnrolled.id);
  check("a learner who isn't enrolled can't start one", !nope.ok && /Enrol/.test((nope as { error: string }).error));
  check("another academy can't use the course's presenter", !(await startLive({ academyId: river.id, courseId: course.id, userId: L })).ok);

  const reservedBefore = (await avatarAllowance(bright.id)).reservedSeconds;
  const st = await go();
  if (!st.ok) throw new Error("start failed: " + st.error);
  const tb = fake.tokenBodies.at(-1) as { personaConfig: Record<string, unknown>; sessionOptions: Record<string, unknown>; maxSessions: number; expiresInSeconds: number };
  check("a token is minted for the learner's browser, never the API key", st.token.startsWith("tok_") && st.token !== "test-key" && st.maxSeconds === LIVE_MAX_SECONDS);
  check("the persona uses the library avatar and the academy language's voice, our server as the brain, and a time limit", tb.personaConfig.avatarId === hana.provider_avatar_id && tb.personaConfig.voiceId === Library.voices(hana).en && tb.personaConfig.llmId === "CUSTOMER_CLIENT_V1" && tb.personaConfig.maxSessionLengthSeconds === LIVE_MAX_SECONDS && tb.personaConfig.languageCode === "en", JSON.stringify(tb.personaConfig));
  check("the token is single-use and short-lived, with the AI disclosure on", tb.maxSessions === 1 && tb.expiresInSeconds <= 300 && tb.sessionOptions.showAIAvatarDisclosure === true);
  check("the presenter's prompt can't be used to answer by itself (no course notes in it)", !/course_notes/.test(String(tb.personaConfig.systemPrompt)));
  check("an open conversation holds back its full time limit", (await avatarAllowance(bright.id)).reservedSeconds === reservedBefore + LIVE_MAX_SECONDS);

  // answers
  const asked: string[] = [];
  const brain: Asker = async (r) => { asked.push(r.user); return { say: "Bend your knees, see module 1.", outside_course: false }; };
  const a1 = await answerLiveQuestion({ academyId: bright.id, userId: L, liveId: st.liveId, question: "How do I lift?", history: [] }, brain);
  check("a question is answered from the course notes by our server", a1.ok && a1.answer === "Bend your knees, see module 1." && /How do I lift\?/.test(asked[0]));
  check("someone else's conversation can't be used", !(await answerLiveQuestion({ academyId: bright.id, userId: notEnrolled.id, liveId: st.liveId, question: "hi", history: [] }, brain)).ok && !(await answerLiveQuestion({ academyId: river.id, userId: L, liveId: st.liveId, question: "hi", history: [] }, brain)).ok);
  check("an empty question is refused without counting", (await answerLiveQuestion({ academyId: bright.id, userId: L, liveId: st.liveId, question: "   ", history: [] }, brain)).ok === false && (await Live.byId(st.liveId))!.questions === 1);
  for (let i = 1; i < LIVE_QUESTIONS_PER_SESSION; i++) await answerLiveQuestion({ academyId: bright.id, userId: L, liveId: st.liveId, question: `q${i}`, history: [] }, brain);
  const over = await answerLiveQuestion({ academyId: bright.id, userId: L, liveId: st.liveId, question: "one more", history: [] }, brain);
  check(`a conversation allows ${LIVE_QUESTIONS_PER_SESSION} questions`, !over.ok && over.error === "limit");
  check("a model failure is reported, not thrown", await (async () => { const s2l = await Live.create({ academyId: bright.id, courseId: course.id, userId: L, presenterId: pres.id, maxSeconds: 60 }); const r = await answerLiveQuestion({ academyId: bright.id, userId: L, liveId: s2l.id, question: "x", history: [] }, async () => { throw new Error("boom"); }); await Live.end(s2l.id); return !r.ok && (r.error === "failed" || r.error === "busy"); })());

  // ending
  await exec("UPDATE avatar_live SET started_at = $1 WHERE id = $2", [new Date(Date.now() - 95_000).toISOString(), st.liveId]);
  const secs = await Live.end(st.liveId);
  check("ending a conversation books the seconds used", secs !== null && secs >= 95 && secs <= 100, String(secs));
  check("ending twice books nothing more", (await Live.end(st.liveId)) === null && (await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM avatar_usage WHERE job_id = $1 AND kind = 'live'", [st.liveId]))!.n === 1);
  check("an ended conversation can't be asked more", !(await answerLiveQuestion({ academyId: bright.id, userId: L, liveId: st.liveId, question: "hi", history: [] }, brain)).ok);

  // closed tab
  const abandoned = await go();
  if (!abandoned.ok) throw new Error(abandoned.error);
  await exec("UPDATE avatar_live SET started_at = $1 WHERE id = $2", [new Date(Date.now() - (LIVE_MAX_SECONDS + 120) * 1000).toISOString(), abandoned.liveId]);
  check("a conversation nobody closed is settled at its full limit by the sync", (await settleStaleLive()) >= 1 && (await Live.byId(abandoned.liveId))!.seconds === LIVE_MAX_SECONDS);
  const second = await go();
  if (!second.ok) throw new Error(second.error);
  const third = await go();
  check("starting a new conversation closes the learner's earlier one", third.ok && (await Live.byId(second.liveId))!.ended_at !== null);
  if (third.ok) await Live.end(third.liveId);

  // daily cap
  await exec("DELETE FROM avatar_live WHERE user_id = $1", [L]);
  for (let i = 0; i < LIVE_DAILY_SESSIONS; i++) await Live.end((await Live.create({ academyId: bright.id, courseId: course.id, userId: L, presenterId: pres.id, maxSeconds: 5 })).id);
  const capped = await go();
  check(`a learner may start ${LIVE_DAILY_SESSIONS} conversations a day`, !capped.ok && /limit/.test((capped as { error: string }).error));
  await exec("DELETE FROM avatar_live WHERE user_id = $1", [L]);

  // allowance
  await exec("UPDATE academies SET tutor_minutes_override = 0 WHERE id = $1", [bright.id]);
  const broke = await go();
  check("no live conversation when the academy has no avatar minutes left", !broke.ok && /minutes/.test((broke as { error: string }).error));
  await exec("UPDATE academies SET tutor_minutes_override = NULL WHERE id = $1", [bright.id]);

  // not configured
  delete process.env.ANAM_API_KEY;
  check("no live conversation without a key", !(await go()).ok);
  process.env.ANAM_API_KEY = "test-key";

  // ---- pass 78: presenters come from the avatars the academy picks, and every academy has some minutes ----
  const again = await Presenters.forAvatar(bright.id, hana, null);
  check("an academy's presenter for a library avatar is reused, not duplicated", again.id === pres.id && (await Presenters.list(bright.id)).filter((p) => p.library_id === hana.id).length === 1);
  const otherAvatar = (await Library.list(true)).find((a) => a.id !== hana.id)!;
  const made = await Presenters.forAvatar(bright.id, otherAvatar, null);
  check("a new avatar gets a presenter named after it, with no photo of its own", made.name === otherAvatar.name && made.library_id === otherAvatar.id && made.photo_id === "");
  const mine = await Sessions.listForCourse(course.id);
  check("a course's sessions are listed for the course screen", mine.length >= 1 && mine.every((m) => m.course_id === course.id));
  await Sessions.setPresenterForCourse(course.id, made.id);
  check("'use this avatar for every module video' moves every session of the course (and only that course)", (await Sessions.listForCourse(course.id)).every((m) => m.presenter_id === made.id));
  await Sessions.setPresenterForCourse(course.id, pres.id);
  const plans = await queryAll<{ key: string; tutor_monthly_minutes: number | null }>("SELECT key, tutor_monthly_minutes FROM subscription_plans");
  check("no seeded plan has avatars switched off", plans.length > 0 && plans.every((pl) => avatarMinutesForPlan(pl) > 0), JSON.stringify(plans));
  check("an academy with no plan on record still gets the fallback minutes", avatarMinutesForPlan(undefined) > 0 && avatarMinutesForAcademy({ tutor_minutes_override: null }, undefined) > 0);

  // unknown enrolment state
  void Enrollments;

  srv.close();
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
