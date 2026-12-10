// What a presenter is allowed to teach from: the text of one course's modules, gathered into numbered "study notes".
// A presenter's scripts and answers come ONLY from these notes (see lib/avatarAi.ts). Text is pulled from lesson text, Word and PowerPoint
// files, page/book/glossary activities, section contents and the *topics* a quiz asks about - never a quiz's answers,
// so a presenter can't be used to read out a graded assessment.
import JSZip from "jszip";
import { Courses, Modules, ModuleItems, Quizzes, QuizQuestions, type ModuleRow } from "@/lib/queries";
import { readFile } from "@/lib/storage";

export interface CorpusModule {
  /** 1-based, the same number the learner sees beside the module on the course page. */
  n: number;
  id: string;
  title: string;
  kind: string;
  text: string;
}
export interface Corpus {
  courseId: string;
  courseTitle: string;
  courseDescription: string;
  modules: CorpusModule[];
}

export const CORPUS_MAX_CHARS = 28_000;
export const MODULE_MAX_CHARS = 6_000;
const FILE_MAX_BYTES = 8 * 1024 * 1024;

const decode = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10))).replace(/&amp;/g, "&");

/** The words in a PowerPoint (slides then speaker notes) or Word file, paragraph by paragraph. */
export async function extractOfficeText(buffer: Buffer, kind: "pptx" | "docx"): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const out: string[] = [];
  const paragraphs = (xml: string, para: RegExp, run: RegExp) => {
    for (const p of xml.match(para) ?? []) {
      const t = (p.match(run) ?? []).map((r) => decode(r.replace(/<[^>]+>/g, ""))).join("");
      if (t.trim()) out.push(t.trim());
    }
  };
  if (kind === "docx") {
    const f = zip.file("word/document.xml");
    if (f) paragraphs(await f.async("string"), /<w:p[ >][\s\S]*?<\/w:p>/g, /<w:t[^>]*>[\s\S]*?<\/w:t>/g);
  } else {
    const slides = Object.keys(zip.files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.replace(/\D/g, "")) - parseInt(b.replace(/\D/g, "")));
    for (const [i, name] of slides.entries()) {
      out.push(`Slide ${i + 1}:`);
      paragraphs(await zip.files[name].async("string"), /<a:p>[\s\S]*?<\/a:p>|<a:p [\s\S]*?<\/a:p>/g, /<a:t[^>]*>[\s\S]*?<\/a:t>/g);
      const notes = zip.file(`ppt/notesSlides/notesSlide${name.replace(/\D/g, "")}.xml`);
      if (notes) {
        const before = out.length;
        paragraphs(await notes.async("string"), /<a:p>[\s\S]*?<\/a:p>|<a:p [\s\S]*?<\/a:p>/g, /<a:t[^>]*>[\s\S]*?<\/a:t>/g);
        // A note that is only the slide number isn't a note.
        if (out.length === before + 1 && /^\d+$/.test(out[out.length - 1])) out.pop();
        else if (out.length > before) out.splice(before, 0, "Speaker notes:");
      }
    }
  }
  return out.join("\n");
}

/** Every string inside a JSON value (page bodies, book chapters, glossary terms), in order. Bounded. */
export function flattenJsonText(json: string | null | undefined, maxChars = 4000): string {
  if (!json) return "";
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    return "";
  }
  const parts: string[] = [];
  let len = 0;
  const walk = (x: unknown, key = "") => {
    if (len >= maxChars) return;
    if (typeof x === "string") {
      // Skip values that are plainly not prose: ids, urls, colours, file keys.
      if (/^(id|url|href|src|path|key|color|colour|type|kind|theme|icon|image|file)/i.test(key) || /^(https?:|\/|#[0-9a-f]{3,8}$)/i.test(x)) return;
      const t = x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (t.length > 1) {
        parts.push(t);
        len += t.length;
      }
    } else if (Array.isArray(x)) x.forEach((y) => walk(y, key));
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x as Record<string, unknown>)) walk(y, k);
  };
  walk(v);
  return parts.join("\n").slice(0, maxChars);
}

async function fileText(m: ModuleRow): Promise<string> {
  if (!m.file_path || !m.file_name) return "";
  const ext = m.file_name.toLowerCase().split(".").pop() ?? "";
  if (ext !== "pptx" && ext !== "docx") return "";
  if ((m.file_size ?? 0) > FILE_MAX_BYTES) return "";
  try {
    const buf = await readFile(m.file_path);
    if (!buf || buf.length > FILE_MAX_BYTES) return "";
    return await extractOfficeText(buf, ext);
  } catch {
    return "";
  }
}

async function oneModuleText(m: ModuleRow): Promise<string> {
  const bits: string[] = [];
  if (m.description) bits.push(m.description);
  switch (m.content_type) {
    case "TEXT":
    case "VIDEO":
      if (m.content_text) bits.push(m.content_text);
      break;
    case "FILE":
      bits.push(await fileText(m));
      break;
    case "QUIZ": {
      const quiz = await Quizzes.byModule(m.id);
      if (quiz) {
        const qs = await QuizQuestions.listByQuiz(quiz.id);
        if (qs.length) bits.push("This module is an assessment. It covers these topics (answers are not shared): " + qs.map((q) => q.prompt).join(" | "));
      }
      break;
    }
    case "LIVE_SESSION":
      if (m.live_start_time) bits.push(`Live session on ${m.live_start_time}.`);
      break;
    default:
      // PAGE, BOOK, LESSON, GLOSSARY, MEDIA, FORUM, CHOICE, ASSIGNMENT ...: the text lives in the activity's settings.
      if (m.content_text) bits.push(m.content_text);
      bits.push(flattenJsonText(m.config_json));
  }
  return bits.map((b) => b.trim()).filter(Boolean).join("\n");
}

/** Shortens notes to fit: every module keeps a fair share, so a long first module can't push out the rest. */
export function trimCorpus(modules: CorpusModule[], total = CORPUS_MAX_CHARS, each = MODULE_MAX_CHARS): CorpusModule[] {
  const capped = modules.map((m) => ({ ...m, text: m.text.length > each ? m.text.slice(0, each) + " …" : m.text }));
  const sum = capped.reduce((n, m) => n + m.text.length, 0);
  if (sum <= total) return capped;
  // Over budget: scale every module down to the same proportion.
  const ratio = total / sum;
  return capped.map((m) => ({ ...m, text: m.text.length > 400 ? m.text.slice(0, Math.max(400, Math.floor(m.text.length * ratio))) + " …" : m.text }));
}

export async function buildCorpus(courseId: string): Promise<Corpus | null> {
  const course = await Courses.byId(courseId);
  if (!course) return null;
  const mods = await Modules.listByCourse(courseId);
  const out: CorpusModule[] = [];
  for (const [i, m] of mods.entries()) {
    let text = await oneModuleText(m);
    if (m.content_type === "SECTIONS") {
      const items = await ModuleItems.listByParent(m.id);
      for (const it of items) {
        const t = await oneModuleText(it);
        text += `\n[${it.title}] ${t}`;
      }
    }
    out.push({ n: i + 1, id: m.id, title: m.title, kind: m.content_type, text: text.trim() });
  }
  return { courseId, courseTitle: course.title, courseDescription: course.description, modules: trimCorpus(out) };
}

/** The notes as the prompt shows them, each module under its number. */
export function corpusToPrompt(c: Corpus): string {
  return c.modules.map((m) => `[MODULE ${m.n}: ${m.title}]\n${m.text || "(no written content yet)"}`).join("\n\n");
}
