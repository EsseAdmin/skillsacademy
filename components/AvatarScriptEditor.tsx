"use client";

// The script editor for a presenter panel: scenes (typed), a finished script pasted and split, or a first draft the AI writes from the
// module's own content (or, for the course intro, from the course description). Fields post as scene_title[] / scene_text[]; nothing
// is saved until the form is submitted, so the author can read and change the draft before anything is rendered.
import { useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { draftPlaceScript, splitAvatarScript } from "@/lib/actions/avatar";
import { AV_LIMITS, CHARS_PER_SECOND, formatDuration, type Scene } from "@/lib/avatarRules";

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900";
const smallBtn = "text-xs font-semibold rounded-md px-3 py-1.5 border border-gray-300 hover:bg-gray-50 disabled:opacity-50";

export default function AvatarScriptEditor({ initial, aiReady, draftFrom }: { initial: Scene[]; aiReady: boolean; draftFrom: { courseId: string; moduleId: string; what: string } }) {
  const slug = usePathname().split("/")[2] ?? "";
  const [scenes, setScenes] = useState<Scene[]>(initial.length ? initial : [{ title: "Welcome", text: "" }]);
  const [undo, setUndo] = useState<Scene[] | null>(null);
  const [paste, setPaste] = useState("");
  const [useAi, setUseAi] = useState(false);
  const [minutes, setMinutes] = useState("2");
  const [err, setErr] = useState("");
  const [busy, start] = useTransition();

  const setScene = (i: number, p: Partial<Scene>) => setScenes((cur) => cur.map((s, k) => (k === i ? { ...s, ...p } : s)));
  const move = (i: number, d: -1 | 1) => setScenes((cur) => { const j = i + d; if (j < 0 || j >= cur.length) return cur; const c = [...cur]; [c[i], c[j]] = [c[j], c[i]]; return c; });
  const replace = (next: Scene[]) => { setUndo(scenes); setScenes(next.length ? next : [{ title: "Welcome", text: "" }]); };
  const total = scenes.reduce((n, s) => n + s.text.length, 0);
  const seconds = Math.round(total / CHARS_PER_SECOND);

  const hasWords = scenes.some((s) => s.text.trim());
  const draft = (m: string) => {
    setErr("");
    start(async () => {
      const r = await draftPlaceScript(slug, draftFrom.courseId, draftFrom.moduleId, Number(m));
      if (r.ok) replace(r.scenes); else { setErr(r.error); setUseAi(false); }
    });
  };
  // ticking the box writes a first draft straight away (when there is nothing typed yet, or after the author agrees to replace it)
  const toggleAi = (on: boolean) => {
    setUseAi(on);
    if (on && (!hasWords || window.confirm("Replace the script you have written with a new AI draft? You can undo this."))) draft(minutes);
    else if (on) setUseAi(false);
  };
  const split = () => {
    setErr("");
    start(async () => {
      const next = await splitAvatarScript(slug, paste);
      if (next.length) { replace(next); setPaste(""); } else setErr("There was nothing to split. Paste the script text first.");
    });
  };

  return (
    <fieldset className="grid gap-3 rounded-lg border border-gray-200 p-4" data-testid="script-editor">
      <legend className="px-1 text-xs font-semibold text-gray-700">What the presenter says</legend>
      <p className="text-xs text-gray-600">Write what the presenter says, in short spoken sentences, one scene for each idea. Every scene becomes a chapter under the video, so learners can jump to it.</p>
      <ul className="grid gap-3">
        {scenes.map((s, i) => (
          <li key={i} className="grid gap-2 rounded-md bg-gray-50 p-3" data-testid="scene-row">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-gray-600">Scene {i + 1}</span>
              <input name="scene_title" value={s.title} onChange={(e) => setScene(i, { title: e.target.value })} maxLength={AV_LIMITS.sceneTitle} aria-label={`Scene ${i + 1} title`} className={`${input} flex-1 min-w-[10rem]`} data-testid="scene-title" />
              <button type="button" className={smallBtn} onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move scene ${i + 1} up`}>↑</button>
              <button type="button" className={smallBtn} onClick={() => move(i, 1)} disabled={i === scenes.length - 1} aria-label={`Move scene ${i + 1} down`}>↓</button>
              <button type="button" className={smallBtn} onClick={() => setScenes((cur) => (cur.length > 1 ? cur.filter((_, k) => k !== i) : cur))} disabled={scenes.length === 1} aria-label={`Remove scene ${i + 1}`}>Remove</button>
            </div>
            <textarea name="scene_text" value={s.text} onChange={(e) => setScene(i, { text: e.target.value })} rows={4} maxLength={AV_LIMITS.sceneText} aria-label={`Scene ${i + 1} text`} className={input} placeholder="What the presenter says in this scene…" data-testid="scene-text" />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={smallBtn} onClick={() => setScenes((cur) => (cur.length < AV_LIMITS.scenes ? [...cur, { title: `Part ${cur.length + 1}`, text: "" }] : cur))} data-testid="scene-add">+ Add a scene</button>
        <span className="text-xs text-gray-600" data-testid="script-stats">{total.toLocaleString()} of {AV_LIMITS.totalText.toLocaleString()} characters · about {formatDuration(seconds)} of video</span>
        {undo && <button type="button" className={smallBtn} onClick={() => { setScenes(undo); setUndo(null); }} data-testid="scene-undo">Undo the last replace</button>}
      </div>
      {total > AV_LIMITS.totalText && <p role="alert" className="text-xs font-semibold text-red-700">The script is too long. Shorten it or split it into two sessions.</p>}

      <details className="rounded-md border border-gray-200 p-3">
        <summary className="cursor-pointer text-xs font-semibold text-gray-700">Paste a finished script and split it into scenes</summary>
        <div className="mt-2 grid gap-2">
          <textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={5} className={input} placeholder="Paste the whole script. Blank lines start a new scene; a line starting with # names the scene." aria-label="Script to split" data-testid="paste-script" />
          <div><button type="button" className={smallBtn} disabled={!paste.trim() || busy} onClick={split} data-testid="paste-split">Replace the scenes with this script</button></div>
        </div>
      </details>

      <div className="rounded-md border border-gray-200 p-3 grid gap-2" data-testid="ai-draft">
        <label className="flex items-start gap-2 text-sm text-gray-900">
          <input type="checkbox" checked={useAi} onChange={(e) => toggleAi(e.target.checked)} disabled={busy || !aiReady} className="mt-0.5" data-testid="ai-script-tick" />
          <span>✨ AI writes the script from {draftFrom.what} <span className="text-xs text-gray-600">(uses one of your AI actions; you can edit the script before you render)</span></span>
        </label>
        {!aiReady && <p className="text-xs text-amber-700">AI drafting isn&apos;t set up on this platform yet. You can still write the script yourself.</p>}
        <div className="flex flex-wrap items-center gap-3 text-xs text-gray-700">
          <label className="flex items-center gap-2">Length
            <select value={minutes} onChange={(e) => setMinutes(e.target.value)} className={`${input} bg-white`} data-testid="ai-minutes">{[1, 2, 3, 5, 8].map((m) => <option key={m} value={m}>about {m} min</option>)}</select>
          </label>
          {useAi && <button type="button" className={smallBtn} disabled={busy} onClick={() => draft(minutes)} data-testid="ai-draft-go">{busy ? "Writing…" : "Write it again"}</button>}
          {busy && !useAi && <span>Writing…</span>}
          <span>Read it through before you render: the AI can get things wrong.</span>
        </div>
      </div>
      {err && <p role="alert" className="text-xs font-semibold text-red-700" data-testid="script-error">{err}</p>}
    </fieldset>
  );
}
