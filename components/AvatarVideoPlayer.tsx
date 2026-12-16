"use client";

// Plays a finished avatar video: the browser's own video controls (seeking works), chapters that jump to each scene and follow the
// video, and the written transcript.
import { useRef, useState } from "react";

export interface PlayerScene {
  title: string;
  text: string;
  start: number | null;
}

export default function AvatarVideoPlayer({
  src, scenes, title, chaptersLabel, transcriptLabel, autoPlay = false,
}: { src: string; scenes: PlayerScene[]; title: string; chaptersLabel: string; transcriptLabel: string; autoPlay?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [now, setNow] = useState(0);
  const timed = scenes.length > 1 && scenes.every((s) => s.start !== null);
  let current = 0;
  if (timed) for (let i = 0; i < scenes.length; i++) if (now >= (scenes[i].start ?? 0) - 0.05) current = i;
  const seek = (t: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => {});
  };
  return (
    <div data-testid="avatar-player">
      <video
        ref={ref}
        src={src}
        controls
        playsInline
        preload="metadata"
        autoPlay={autoPlay}
        aria-label={title}
        onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)}
        className="w-full max-h-[70vh] rounded-lg bg-black"
        data-testid="avatar-video"
      />
      {timed && (
        <div className="mt-3">
          <div className="text-xs font-semibold text-gray-500 mb-1">{chaptersLabel}</div>
          <div className="flex flex-wrap gap-2" data-testid="avatar-chapters" data-current={current}>
            {scenes.map((s, i) => (
              <button
                key={i}
                type="button"
                onClick={() => seek(s.start ?? 0)}
                data-testid={`avatar-chapter-${i}`}
                aria-current={i === current}
                className={`rounded-full border px-3 py-1 text-xs ${i === current ? "bg-gray-900 text-white border-gray-900" : "border-gray-300 text-gray-700 hover:bg-gray-50"}`}
              >
                {i + 1}. {s.title}
              </button>
            ))}
          </div>
        </div>
      )}
      <details className="mt-3 text-sm" data-testid="avatar-transcript">
        <summary className="cursor-pointer text-gray-600">{transcriptLabel}</summary>
        <div className="mt-2 space-y-2 text-gray-700">
          {scenes.map((s, i) => (
            <p key={i}>{scenes.length > 1 && <strong>{s.title}. </strong>}{s.text}</p>
          ))}
        </div>
      </details>
    </div>
  );
}
