// The presenter panels' shared, pure rules (no database, no network): script cleaning and limits, timing, the monthly minutes
// allowance, the answers a presenter may give, and the byte-range arithmetic used to serve videos. Used by the studio screens,
// the server code, the render worker's contract and the tests.
//
// What the studio is: staff give a presenter (a photo + a voice) a script, a GPU worker the platform owns renders it as a real
// talking video, and learners watch it on a module or course page or ask the presenter a question and get a short clip back.
// Nothing is sent to an outside avatar, voice or video service.

/** The Digital Tutor section's course list, and one course in it, for an academy admin or an instructor. */
export const tutorHome = (slug: string, role: string) => `/a/${slug}/${role === "INSTRUCTOR" ? "instructor" : "admin"}/digital-tutor`;
export const coursePage = (slug: string, role: string, courseId: string) => `${tutorHome(slug, role)}/${courseId}`;

/** Which panel on a Digital Tutor course page: the course's own card ("course"), the course intro ("intro"), or one module's (its id). */
export const panelKey = (moduleId: string | null) => moduleId ?? "intro";
export const panelAnchor = (key: string) => (key === "course" ? "presenter" : `presenter-${key}`);

// ---------- scripts ----------
export const AV_LIMITS = {
  scenes: 40,
  sceneTitle: 120,
  sceneText: 2000,
  /** all scenes together: about 17 minutes of speech */
  totalText: 15000,
  title: 120,
  name: 40,
  topic: 200,
  notes: 6000,
  question: 500,
  /** a spoken answer to a learner's question */
  answerChars: 600,
};

export interface Scene {
  title: string;
  text: string;
}

export class AvatarInputError extends Error {}

const clip = (v: unknown, max: number) => String(v ?? "").replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").slice(0, max).trim();
const oneLine = (v: unknown, max: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export const cleanName = (raw: unknown, fallback = "Presenter") => oneLine(raw, AV_LIMITS.name) || fallback;
export const cleanTitle = (raw: unknown, fallback = "Untitled session") => oneLine(raw, AV_LIMITS.title) || fallback;
/** A voice id as the engine reported it (letters, digits and a few separators), or "" for the engine's default voice. */
export const cleanVoiceId = (raw: unknown) => (/^[A-Za-z0-9_.:@+-]{1,80}$/.test(String(raw ?? "").trim()) ? String(raw).trim() : "");

/** The words that are actually spoken: markdown marks, tags and links removed. */
export function speakable(raw: unknown): string {
  return String(raw ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_#`>~]+/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** About 14 characters of speech a second at a natural pace (a little under 170 words a minute). */
export const CHARS_PER_SECOND = 14;
export function estimateSeconds(scenes: Scene[]): number {
  const chars = scenes.reduce((n, s) => n + speakable(s.text).length, 0);
  return Math.max(chars ? 2 : 0, Math.round(chars / CHARS_PER_SECOND));
}
export function formatDuration(seconds: number): string {
  const s0 = Math.max(0, Math.round(seconds));
  if (s0 < 60) return `${s0} sec`;
  const m = Math.floor(s0 / 60), s = s0 % 60;
  return s ? `${m} min ${s} sec` : `${m} min`;
}
export function formatMinutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  return m < 1 && seconds > 0 ? "<1 min" : `${m} min`;
}

export function cleanScenes(titles: string[], texts: string[]): Scene[] {
  const scenes: Scene[] = [];
  for (let i = 0; i < Math.min(Math.max(titles.length, texts.length), AV_LIMITS.scenes); i++) {
    const text = clip(speakable(texts[i]), AV_LIMITS.sceneText);
    if (!text) continue;
    scenes.push({ title: oneLine(speakable(titles[i]), AV_LIMITS.sceneTitle) || `Part ${scenes.length + 1}`, text });
  }
  return scenes;
}

/** Throws AvatarInputError if there is nothing to say or it is too long. */
export function checkScenes(scenes: Scene[]): Scene[] {
  if (scenes.length === 0) throw new AvatarInputError("Write what the presenter should say: add at least one scene with some text.");
  const total = scenes.reduce((n, s) => n + s.text.length, 0);
  if (total > AV_LIMITS.totalText) throw new AvatarInputError(`That script is too long (${total} characters). Keep it under ${AV_LIMITS.totalText}, or split it into two sessions.`);
  return scenes;
}

export function parseScenesForm(fd: FormData): Scene[] {
  return checkScenes(cleanScenes(fd.getAll("scene_title").map(String), fd.getAll("scene_text").map(String)));
}

export function readScenes(raw: string | null | undefined): Scene[] {
  let list: unknown = [];
  try {
    list = raw ? JSON.parse(raw) : [];
  } catch { /* an unreadable script reads as empty */ }
  const arr = (Array.isArray(list) ? list : []).filter((s) => s && typeof s === "object") as Record<string, unknown>[];
  return cleanScenes(arr.map((s) => String(s.title ?? "")), arr.map((s) => String(s.text ?? "")));
}

/** Sentences, with very long ones broken at commas or spaces. */
export function sentencesOf(text: string, maxLen = 220): string[] {
  const flat = speakable(text).replace(/\s+/g, " ");
  const raw = flat.match(/[^.!?…]+[.!?…]*["')\]]*\s*/g) ?? [];
  const out: string[] = [];
  for (const piece of raw.map((p) => p.trim()).filter(Boolean)) {
    let rest = piece;
    while (rest.length > maxLen) {
      let cut = rest.lastIndexOf(",", maxLen);
      if (cut < maxLen * 0.4) cut = rest.lastIndexOf(" ", maxLen);
      if (cut < maxLen * 0.4) cut = maxLen;
      out.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

/** Cuts pasted text into scenes: at blank lines first, then at sentence ends so no scene is longer than `target` characters. */
export function splitIntoScenes(text: string, target = 600): Scene[] {
  const blocks = String(text ?? "").replace(/\r\n/g, "\n").split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const scenes: Scene[] = [];
  const push = (t: string, title = "") => {
    const body = clip(speakable(t), AV_LIMITS.sceneText);
    if (scenes.length < AV_LIMITS.scenes && body) scenes.push({ title: oneLine(title, AV_LIMITS.sceneTitle) || `Part ${scenes.length + 1}`, text: body });
  };
  for (const b of blocks) {
    const m = b.match(/^#{1,3}\s*(.+)\n([\s\S]+)$/);
    const title = m ? m[1].trim() : "";
    const body = m ? m[2].trim() : b;
    if (body.length <= target) { push(body, title); continue; }
    let acc = "";
    let first = true;
    for (const s of sentencesOf(body, target)) {
      if (acc && (acc + " " + s).length > target) { push(acc, first ? title : ""); first = false; acc = s; } else acc = acc ? `${acc} ${s}` : s;
    }
    if (acc) push(acc, first ? title : "");
  }
  return scenes;
}

/** What the AI's script tool returns, made safe. Null if nothing usable came back. */
export function normalizeDraft(raw: unknown): Scene[] | null {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = (Array.isArray(o.scenes) ? o.scenes : []).filter((s) => s && typeof s === "object") as Record<string, unknown>[];
  const scenes = cleanScenes(list.map((s) => String(s.title ?? "")), list.map((s) => String(s.text ?? "")));
  return scenes.length ? scenes : null;
}

/** A spoken answer made safe to show and render: plain text, no markdown, bounded. */
export function cleanAnswer(raw: unknown): string {
  return clip(speakable(raw).replace(/\s*\n+\s*/g, " "), AV_LIMITS.answerChars);
}
export function cleanQuestion(raw: unknown): string {
  return String(raw ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, AV_LIMITS.question);
}

// ---------- the monthly allowance ----------
// Avatar minutes are counted apart from the AI actions used to write content. A video costs GPU time, so the figures are small:
// the plan's own number (subscription_plans.tutor_monthly_minutes) or, for one academy, the Super Admin's override
// (academies.tutor_minutes_override). Those two columns date from the retired Digital tutor; they now hold avatar video minutes.
export const DEFAULT_AVATAR_MINUTES: Record<string, number> = { starter: 10, growth: 60, enterprise: 300 };
export const FALLBACK_AVATAR_MINUTES = 10;
export function avatarMinutesForPlan(plan: { key: string; tutor_monthly_minutes?: number | null } | undefined | null): number {
  if (!plan) return FALLBACK_AVATAR_MINUTES;
  const own = plan.tutor_monthly_minutes;
  if (own !== null && own !== undefined) return Math.max(0, own);
  return DEFAULT_AVATAR_MINUTES[plan.key] ?? FALLBACK_AVATAR_MINUTES;
}
export function avatarMinutesForAcademy(
  academy: { tutor_minutes_override?: number | null } | undefined | null,
  plan: { key: string; tutor_monthly_minutes?: number | null } | undefined | null
): number {
  const o = academy?.tutor_minutes_override;
  if (o !== null && o !== undefined) return Math.max(0, o);
  return avatarMinutesForPlan(plan);
}
/** Reads an "avatar minutes per month" box: blank = use the plan's figure. */
export function parseAvatarMinutes(raw: string): { ok: true; value: number | null } | { ok: false; error: string } {
  const t = String(raw ?? "").trim().replace(/,/g, "");
  if (t === "") return { ok: true, value: null };
  if (!/^\d{1,7}$/.test(t)) return { ok: false, error: "Enter a whole number of avatar video minutes (0 or more), or leave it blank to use the plan's allowance." };
  return { ok: true, value: parseInt(t, 10) };
}

// ---------- the render queue ----------
export const JOB_STATUSES = ["queued", "claimed", "done", "failed", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
/** A job that is claimed but has sent no sign of life for this long goes back to the queue. */
export const STALE_CLAIM_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 3;
/** The engine counts as online if it asked for work this recently. */
export const ENGINE_ONLINE_MS = 5 * 60_000;
export function engineOnline(lastSeenAt: string | null | undefined, now = Date.now()): boolean {
  if (!lastSeenAt) return false;
  const t = Date.parse(lastSeenAt);
  return Number.isFinite(t) && now - t <= ENGINE_ONLINE_MS;
}
/** A learner may ask the presenter this many questions in 24 hours (each one is a short render). */
export const LEARNER_DAILY_QUESTIONS = 20;
/** Questions asked with a clip are kept this long, then deleted with their video. */
export const ANSWER_KEEP_DAYS = 30;
export const MAX_ANSWER_SECONDS = 90;

// ---------- the finished video ----------
/** The worker uploads a video in pieces of exactly this size (the last one is shorter): a serverless request body is limited to a few MB. */
export const PART_SIZE = 4 * 1024 * 1024;
export const MAX_PART_BYTES = PART_SIZE + 64 * 1024;
export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
export const MAX_PARTS = Math.ceil(MAX_VIDEO_BYTES / PART_SIZE) + 1;

export type ByteRange = { start: number; end: number };
/**
 * Reads an HTTP Range header against a file of `total` bytes. Returns the range to send (at most `maxLen` bytes, so a response always fits
 * in a serverless reply), "none" when there is no header, or "unsatisfiable".
 */
export function parseRange(header: string | null | undefined, total: number, maxLen: number): ByteRange | "none" | "unsatisfiable" {
  if (total <= 0) return "unsatisfiable";
  const h = String(header ?? "").trim();
  if (!h) return "none";
  const m = h.match(/^bytes=(\d*)-(\d*)$/i);
  if (!m || (m[1] === "" && m[2] === "")) return "unsatisfiable";
  let start: number, end: number;
  if (m[1] === "") {
    const n = parseInt(m[2], 10);
    if (!(n > 0)) return "unsatisfiable";
    start = Math.max(0, total - n);
    end = total - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] === "" ? total - 1 : Math.min(parseInt(m[2], 10), total - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= total || end < start) return "unsatisfiable";
  return { start, end: Math.min(end, start + maxLen - 1) };
}

/** Which stored pieces cover a byte range, and the slice of each to send. `sizes` are the stored piece sizes in order. */
export function partsForRange(sizes: number[], r: ByteRange): { idx: number; from: number; to: number }[] {
  const out: { idx: number; from: number; to: number }[] = [];
  let offset = 0;
  for (let i = 0; i < sizes.length; i++) {
    const pStart = offset, pEnd = offset + sizes[i] - 1;
    offset += sizes[i];
    if (pEnd < r.start) continue;
    if (pStart > r.end) break;
    out.push({ idx: i, from: Math.max(r.start, pStart) - pStart, to: Math.min(r.end, pEnd) - pStart });
  }
  return out;
}

// ---------- what the worker reports ----------
export interface EngineVoice {
  id: string;
  label: string;
  language: string;
  gender: "female" | "male" | "neutral";
}
export function cleanVoices(raw: unknown): EngineVoice[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: EngineVoice[] = [];
  const seen = new Set<string>();
  for (const v of list.slice(0, 200)) {
    if (!v || typeof v !== "object") continue;
    const o = v as Record<string, unknown>;
    const id = cleanVoiceId(o.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const g = String(o.gender);
    out.push({ id, label: oneLine(o.label, 60) || id, language: oneLine(o.language, 12).toLowerCase(), gender: g === "female" || g === "male" ? g : "neutral" });
  }
  return out;
}

export interface SceneTime {
  start: number;
  end: number;
}
/** The scene start/end seconds a worker reports for a finished video: one pair per scene, in order, never going backwards. */
export function cleanSceneTimes(raw: unknown, sceneCount: number, duration: number): SceneTime[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: SceneTime[] = [];
  let prev = 0;
  for (let i = 0; i < Math.min(list.length, sceneCount); i++) {
    const o = (list[i] && typeof list[i] === "object" ? list[i] : {}) as Record<string, unknown>;
    const s = Number(o.start), e = Number(o.end);
    if (!Number.isFinite(s) || !Number.isFinite(e)) break;
    const start = Math.min(Math.max(prev, s), duration);
    const end = Math.min(Math.max(start, e), duration);
    out.push({ start: Math.round(start * 10) / 10, end: Math.round(end * 10) / 10 });
    prev = end;
  }
  return out.length === sceneCount ? out : [];
}
export function readSceneTimes(raw: string | null | undefined): SceneTime[] {
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x) => x && Number.isFinite(x.start) && Number.isFinite(x.end)).map((x) => ({ start: Number(x.start), end: Number(x.end) })) : [];
  } catch {
    return [];
  }
}

// ---------- the hosted avatar provider (Anam) ----------
// A library presenter has no photo of its own: it points at one of the platform's real-human avatars. Its lesson videos are rendered
// by the provider as one script (scene texts spoken one after another), and its learner Q&A is a live conversation.
/** One live conversation with a presenter may last this long (the provider bills per second of the call, idle time included). */
export const LIVE_MAX_SECONDS = 180;
/** Questions a learner can ask in one live conversation. */
export const LIVE_QUESTIONS_PER_SESSION = 12;
/** Live conversations one learner may start in 24 hours. */
export const LIVE_DAILY_SESSIONS = 6;
/** A render that the provider has not finished after this long is given up on. */
export const ANAM_RENDER_TIMEOUT_MS = 45 * 60_000;
/** A provider script is limited to this many characters. */
export const ANAM_SCRIPT_MAX = 20_000;

/** What the provider speaks for a session: the scene texts, one after another, separated by a blank line (titles are not spoken). */
export function anamScript(scenes: Scene[]): string {
  return scenes.map((s) => speakable(s.text)).filter(Boolean).join("\n\n").slice(0, ANAM_SCRIPT_MAX);
}

/**
 * Scene start/end seconds for a single-script video, estimated from how much each scene says (the provider doesn't report scene timing).
 * Always one pair per scene, in order, covering the whole duration.
 */
export function estimateSceneTimes(scenes: Scene[], duration: number): SceneTime[] {
  const weights = scenes.map((s) => Math.max(1, speakable(s.text).length));
  const total = weights.reduce((n, w) => n + w, 0) || 1;
  const out: SceneTime[] = [];
  let at = 0;
  for (let i = 0; i < scenes.length; i++) {
    const end = i === scenes.length - 1 ? duration : at + (duration * weights[i]) / total;
    out.push({ start: Math.round(at * 10) / 10, end: Math.round(end * 10) / 10 });
    at = end;
  }
  return out;
}

export type Gender = "female" | "male" | "neutral";
export const LIBRARY_LANGS = ["en", "fr", "es", "de", "pt"] as const;
/** The voice a library avatar uses for a language: its own map first, English as the fallback, "" if it has none. */
export function pickLibraryVoice(voices: Record<string, string>, language: string): string {
  const l = String(language ?? "en").slice(0, 2).toLowerCase();
  return cleanVoiceId(voices[l]) || cleanVoiceId(voices.en) || "";
}
export function readVoiceMap(raw: string | null | undefined): Record<string, string> {
  try {
    const o = raw ? JSON.parse(raw) : {};
    const out: Record<string, string> = {};
    for (const l of LIBRARY_LANGS) if (o && typeof o === "object" && cleanVoiceId((o as Record<string, unknown>)[l])) out[l] = String((o as Record<string, unknown>)[l]).trim();
    return out;
  } catch {
    return {};
  }
}
/** A provider avatar id (a UUID). */
export const cleanProviderId = (raw: unknown) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(raw ?? "").trim()) ? String(raw).trim().toLowerCase() : "");
/** Where a library portrait may be fetched from (https only, and only the provider's own image hosts). */
export function allowedPortraitUrl(raw: unknown): string {
  try {
    const u = new URL(String(raw ?? ""));
    if (u.protocol !== "https:") return "";
    if (u.hostname === "lab.anam.ai" || u.hostname.endsWith(".public.blob.vercel-storage.com")) return u.toString();
  } catch { /* not a URL */ }
  return "";
}
