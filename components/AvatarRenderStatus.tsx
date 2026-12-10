"use client";

// Shows where a render is (waiting for the engine, rendering with a progress bar) and refreshes the page when it finishes or fails.
import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { sessionStatus, type SessionStatus } from "@/lib/actions/avatar";

export default function AvatarRenderStatus({ sessionId, initial, engineOnline }: { sessionId: string; initial: SessionStatus["state"]; engineOnline: boolean }) {
  const slug = usePathname().split("/")[2] ?? "";
  const router = useRouter();
  const [st, setSt] = useState<SessionStatus | null>(null);
  const state = st?.state ?? initial;
  const active = state === "waiting" || state === "rendering";

  useEffect(() => {
    if (!active) return;
    let stop = false;
    const tick = async () => {
      const s = await sessionStatus(slug, sessionId).catch(() => null);
      if (stop || !s) return;
      setSt(s);
      if (s.state !== "waiting" && s.state !== "rendering") router.refresh();
    };
    const id = setInterval(tick, 4000);
    return () => { stop = true; clearInterval(id); };
  }, [active, slug, sessionId, router]);

  if (!active) return null;
  const pct = st?.progress ?? 0;
  return (
    <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900" role="status" data-testid="render-status" data-state={state}>
      {state === "waiting" ? (
        <>Waiting for the render engine{engineOnline ? "…" : ", which looks offline right now. The video will start as soon as it is back."}</>
      ) : (
        <>
          Rendering{st?.stage ? ` (${st.stage})` : ""}… {pct}%
          <div className="mt-2 h-2 w-full rounded-full bg-blue-100"><div className="h-2 rounded-full bg-blue-600" style={{ width: `${pct}%` }} data-testid="render-bar" /></div>
        </>
      )}
      <div className="text-xs text-blue-800 mt-1">You can leave this page: the video keeps rendering and will be here when it is done.</div>
    </div>
  );
}
