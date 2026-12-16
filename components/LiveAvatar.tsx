"use client";

// "Talk to the presenter": a live conversation with a real-human library avatar. The avatar's face and voice come from the hosted
// avatar service over WebRTC (loaded only when the learner clicks, so the course page stays light); every answer is written by OUR
// server from the course notes and handed to the avatar to speak. The learner can speak (microphone) or type.
import { useCallback, useEffect, useRef, useState } from "react";
import { startLiveSession, answerLive, endLiveSession } from "@/lib/actions/avatarLive";

export interface LiveLabels {
  title: string; hint: string; start: string; connecting: string; stop: string; ended: string; disclosure: string;
  placeholder: string; button: string; thinking: string; you: string; error: string; notCovered: string; listening: string; timeLeft: string; limit: string;
}
interface Turn { q: string; a: string; outside: boolean }

type AnamClientLike = {
  streamToVideoElement(id: string, audio?: MediaStream): Promise<void>;
  talk(text: string): Promise<void>;
  interruptPersona(): void;
  stopStreaming(): Promise<void>;
  addListener(event: string, cb: (...args: never[]) => void): void;
};

/** A silent audio stream, for a learner who doesn't allow the microphone: they can still type. */
function silentStream(): MediaStream | undefined {
  try {
    const ctx = new AudioContext();
    return ctx.createMediaStreamDestination().stream;
  } catch {
    return undefined;
  }
}

export default function LiveAvatar({ slug, courseId, name, photoUrl, labels }: { slug: string; courseId: string; name: string; photoUrl: string; labels: LiveLabels }) {
  const [phase, setPhase] = useState<"idle" | "connecting" | "live" | "ended">("idle");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [left, setLeft] = useState(0);
  const clientRef = useRef<AnamClientLike | null>(null);
  const liveIdRef = useRef<string | null>(null);
  const turnsRef = useRef<Turn[]>([]);
  const handled = useRef<Set<string>>(new Set());
  const asking = useRef(false);
  const leftRef = useRef(0);
  const videoId = `live-video-${courseId}`;
  useEffect(() => { turnsRef.current = turns; leftRef.current = left; });

  const finish = useCallback(async () => {
    const id = liveIdRef.current;
    liveIdRef.current = null;
    const c = clientRef.current;
    clientRef.current = null;
    setPhase("ended");
    try { await c?.stopStreaming(); } catch { /* already closed */ }
    if (id) await endLiveSession(slug, id).catch(() => {});
  }, [slug]);

  // Close the conversation if the learner leaves the page.
  useEffect(() => () => {
    const id = liveIdRef.current;
    const c = clientRef.current;
    if (c) c.stopStreaming().catch(() => {});
    if (id) endLiveSession(slug, id).catch(() => {});
  }, [slug]);

  // Count down the time left; the server also stops the conversation at its limit.
  useEffect(() => {
    if (phase !== "live") return;
    const t = setInterval(() => {
      setLeft((s) => (s <= 1 ? 0 : s - 1));
      if (leftRef.current <= 1) void finish();
    }, 1000);
    return () => clearInterval(t);
  }, [phase, finish]);

  const ask = useCallback(async (question: string) => {
    const text = question.trim();
    const id = liveIdRef.current;
    if (!text || !id || asking.current) return;
    asking.current = true;
    setBusy(true);
    setErr("");
    try {
      const history = turnsRef.current.slice(-3).map((t) => ({ q: t.q, a: t.a }));
      const r = await answerLive(slug, id, text, history);
      if (!r.ok) {
        if (r.error === "ended") await finish();
        else setErr(r.error === "limit" ? labels.limit : labels.error);
      } else {
        setTurns((cur) => [...cur, { q: text, a: r.answer, outside: r.outsideCourse }]);
        try {
          clientRef.current?.interruptPersona();
          await clientRef.current?.talk(r.answer);
        } catch { /* the written answer is still shown */ }
      }
    } catch {
      setErr(labels.error);
    }
    asking.current = false;
    setBusy(false);
  }, [slug, finish, labels.error, labels.limit]);

  async function start() {
    setErr("");
    setPhase("connecting");
    try {
      const r = await startLiveSession(slug, courseId);
      if (!r.ok) { setErr(r.error); setPhase("idle"); return; }
      liveIdRef.current = r.liveId;
      setLeft(r.maxSeconds);
      const sdk = await import("@anam-ai/js-sdk");
      const client = sdk.createClient(r.token) as unknown as AnamClientLike;
      clientRef.current = client;
      handled.current = new Set();
      client.addListener(sdk.AnamEvent.MESSAGE_HISTORY_UPDATED, ((messages: { id: string; role: string; content: string }[]) => {
        // each time the learner finishes speaking, their words arrive as a "user" message: answer each one once
        for (const m of messages) {
          if (m.role === "user" && m.content && !handled.current.has(m.id)) {
            handled.current.add(m.id);
            void ask(m.content);
          }
        }
      }) as never);
      client.addListener(sdk.AnamEvent.CONNECTION_CLOSED, (() => { if (liveIdRef.current) void finish(); }) as never);
      setPhase("live");
      // wait a tick so the <video> exists before the stream is attached
      await new Promise((res) => setTimeout(res, 50));
      try {
        await client.streamToVideoElement(videoId);
      } catch {
        // microphone refused or missing: carry on with typing only
        await client.streamToVideoElement(videoId, silentStream());
      }
    } catch {
      setErr(labels.error);
      await finish();
      setPhase("idle");
    }
  }

  const mm = String(Math.floor(left / 60)), ss = String(left % 60).padStart(2, "0");

  return (
    <section className="app-card p-5 mb-6" data-testid="live-presenter">
      <div className="flex items-center gap-3 mb-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photoUrl} alt="" className="w-12 h-12 rounded-full object-cover bg-gray-100" />
        <div className="flex-1">
          <h2 className="font-semibold text-gray-900">{labels.title}</h2>
          <p className="text-xs text-gray-500">{labels.hint}</p>
        </div>
        {phase === "live" && (
          <div className="text-xs text-gray-500 tabular-nums" data-testid="live-timer" aria-label={labels.timeLeft}>{mm}:{ss}</div>
        )}
      </div>

      {phase === "idle" || phase === "ended" ? (
        <div>
          {phase === "ended" && <p className="text-sm text-gray-600 mb-2" data-testid="live-ended">{labels.ended}</p>}
          <button type="button" onClick={start} className="rounded-md px-4 py-2 text-sm font-semibold app-btn-accent" data-testid="live-start">{labels.start}</button>
        </div>
      ) : (
        <div>
          <div className="relative rounded-xl overflow-hidden bg-gray-900 aspect-video max-w-xl mx-auto">
            <video id={videoId} autoPlay playsInline className="w-full h-full object-cover" data-testid="live-video" />
            {phase === "connecting" && <div className="absolute inset-0 grid place-items-center text-white text-sm">{labels.connecting}</div>}
          </div>
          <p className="text-[11px] text-gray-500 text-center mt-1">{labels.disclosure}</p>
          <p className="text-xs text-gray-500 text-center mt-1" aria-live="polite">{busy ? labels.thinking : labels.listening}</p>
          <div className="space-y-3 my-3" aria-live="polite">
            {turns.map((t, i) => (
              <div key={i} data-testid={`live-turn-${i}`}>
                <div className="text-sm text-gray-800"><span className="font-semibold">{labels.you}:</span> {t.q}</div>
                <div className="text-sm text-gray-700 mt-1"><span className="font-semibold">{name}:</span> {t.a}</div>
                {t.outside && <div className="text-xs text-amber-700 mt-1">{labels.notCovered}</div>}
              </div>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); const v = q; setQ(""); void ask(v); }} className="flex gap-2">
            <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} placeholder={labels.placeholder} className="flex-1 rounded-md border border-gray-300 px-3 py-2 text-sm" aria-label={labels.placeholder} data-testid="live-input" disabled={phase !== "live"} />
            <button type="submit" disabled={busy || phase !== "live" || !q.trim()} className="rounded-md px-4 py-2 text-sm font-semibold app-btn-accent disabled:opacity-50" data-testid="live-send">{labels.button}</button>
            <button type="button" onClick={() => void finish()} className="text-sm px-3 py-2 rounded-lg border border-gray-300 text-gray-700" data-testid="live-stop">{labels.stop}</button>
          </form>
        </div>
      )}
      {err && <p className="text-sm text-red-600 mt-2" role="alert" data-testid="live-error">{err}</p>}
    </section>
  );
}
