"use client";

// "Ask the presenter": the learner types a question, the written answer appears straight away, and the presenter's video answer is
// collected as it renders (the page asks for its progress every few seconds), then plays in place.
import { useEffect, useRef, useState } from "react";
import { askPresenter, answerStatus } from "@/lib/actions/avatarLearner";

export interface AskLabels {
  title: string; hint: string; placeholder: string; button: string; thinking: string; rendering: string;
  videoFailed: string; offline: string; you: string; error: string; notCovered: string;
}
interface Turn {
  q: string;
  a: string;
  outside: boolean;
  jobId: string | null;
  state: "text" | "rendering" | "ready" | "failed" | "offline";
  pct: number;
  url?: string;
}

export default function AskPresenter({ slug, courseId, name, photoUrl, labels }: { slug: string; courseId: string; name: string; photoUrl: string; labels: AskLabels }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const turnsRef = useRef<Turn[]>([]);
  useEffect(() => { turnsRef.current = turns; });

  // Collect the clips that are still rendering.
  useEffect(() => {
    if (!turns.some((t) => t.state === "rendering")) return;
    let stopped = false;
    const tick = async () => {
      for (const [i, t] of turnsRef.current.entries()) {
        if (t.state !== "rendering" || !t.jobId) continue;
        const s = await answerStatus(slug, t.jobId).catch(() => null);
        if (stopped || !s) continue;
        setTurns((cur) => cur.map((x, j) => (j !== i ? x : s.status === "ready" ? { ...x, state: "ready", url: s.url, pct: 100 } : s.status === "failed" ? { ...x, state: "failed" } : { ...x, pct: s.progress })));
      }
    };
    const id = setInterval(tick, 3000);
    return () => { stopped = true; clearInterval(id); };
  }, [turns, slug]);

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const question = q.trim();
    if (!question || busy) return;
    setBusy(true);
    setErr("");
    const history = turns.slice(-3).map((t) => ({ q: t.q, a: t.a }));
    try {
      const r = await askPresenter(slug, courseId, question, history);
      if (!r.ok) {
        setErr(r.error === "busy" || r.error === "failed" ? labels.error : r.error);
      } else {
        setTurns((cur) => [...cur, { q: question, a: r.answer, outside: r.outsideCourse, jobId: r.jobId, state: r.jobId ? "rendering" : "offline", pct: 0 }]);
        setQ("");
      }
    } catch {
      setErr(labels.error);
    }
    setBusy(false);
  }

  return (
    <section className="app-card p-5 mb-6" data-testid="ask-presenter">
      <div className="flex items-center gap-3 mb-1">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photoUrl} alt="" className="w-12 h-12 rounded-full object-cover bg-gray-100" />
        <div>
          <h2 className="font-semibold text-gray-900">{labels.title}</h2>
          <p className="text-xs text-gray-500">{labels.hint}</p>
        </div>
      </div>
      <div className="space-y-4 my-4" aria-live="polite">
        {turns.map((t, i) => (
          <div key={i} data-testid={`ask-turn-${i}`}>
            <div className="text-sm text-gray-800"><span className="font-semibold">{labels.you}:</span> {t.q}</div>
            {t.state === "ready" && t.url && (
              // eslint-disable-next-line jsx-a11y/media-has-caption
              <video src={t.url} controls autoPlay playsInline className="mt-2 w-full max-w-md rounded-lg bg-black" data-testid={`ask-video-${i}`} />
            )}
            {t.state === "rendering" && <div className="mt-2 text-xs text-gray-500" data-testid={`ask-rendering-${i}`}>{labels.rendering.replace("{pct}", String(t.pct))}</div>}
            <div className="mt-2 text-sm text-gray-700 bg-gray-50 rounded-md p-3" data-testid={`ask-answer-${i}`}>
              <span className="font-semibold">{name}:</span> {t.a}
              {t.outside && <div className="text-xs text-amber-700 mt-1">{labels.notCovered}</div>}
            </div>
            {t.state === "failed" && <div className="mt-1 text-xs text-gray-500">{labels.videoFailed}</div>}
            {t.state === "offline" && <div className="mt-1 text-xs text-gray-500" data-testid={`ask-offline-${i}`}>{labels.offline}</div>}
          </div>
        ))}
        {busy && <div className="text-sm text-gray-500" data-testid="ask-thinking">{labels.thinking}</div>}
      </div>
      <form onSubmit={ask} className="flex gap-2">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={500}
          placeholder={labels.placeholder}
          aria-label={labels.placeholder}
          data-testid="ask-input"
          className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
        <button type="submit" disabled={busy || !q.trim()} data-testid="ask-submit" className="rounded-md px-4 py-2 text-sm font-semibold app-btn-accent disabled:opacity-50">
          {labels.button}
        </button>
      </form>
      {err && <p role="alert" className="text-sm text-red-600 mt-2" data-testid="ask-error">{err}</p>}
    </section>
  );
}
