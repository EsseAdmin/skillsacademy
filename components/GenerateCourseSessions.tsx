"use client";

// "Generate a session for every module": the browser walks the course's modules one at a time (each one is an AI draft of about a
// minute of video from the module's own content), so a long course never hits a request time limit and the author sees each result.
import { useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import { generateModuleSession } from "@/lib/actions/avatar";

export interface GenCourse { id: string; title: string; modules: { id: string; title: string }[] }
const input = "rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 bg-white";

export default function GenerateCourseSessions({ course, presenterName }: { course: GenCourse; presenterName: string }) {
  const slug = usePathname().split("/")[2] ?? "";
  const router = useRouter();
  const [minutes, setMinutes] = useState("2");
  const [render, setRender] = useState(true);
  const [log, setLog] = useState<{ title: string; ok: boolean; text: string }[]>([]);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);

  async function run() {
    setRunning(true); setDone(false); setLog([]);
    for (const m of course.modules) {
      let r;
      try {
        r = await generateModuleSession(slug, course.id, m.id, Number(minutes), render);
      } catch {
        r = { ok: false as const, error: "That module couldn't be processed." };
      }
      setLog((cur) => [...cur, r.ok ? { title: m.title, ok: true, text: r.rendered ? "script written, video queued" : `script written${r.note ? ` (${r.note})` : ""}` } : { title: m.title, ok: !!(r as { skip?: boolean }).skip, text: r.error }]);
      if (!r.ok && !(r as { skip?: boolean }).skip) break; // a real failure (AI limit, minutes used up…) stops the run
    }
    setRunning(false); setDone(true);
    router.refresh();
  }

  return (
    <details className="rounded-md border border-gray-200 p-3" data-testid={`gen-${course.id}`}>
      <summary className="cursor-pointer text-xs font-semibold text-gray-700">✨ Write a script for every module with AI</summary>
      <div className="mt-2 grid gap-2">
        <p className="text-xs text-gray-600">For each module with enough written content, the AI drafts a spoken script from that module only (one AI action each) and gives it to {presenterName}. Nothing is invented from outside the module. Modules that already have a script are left alone, and you can read and edit every script in its module below.</p>
        <div className="flex flex-wrap gap-3 items-end">
          <label className="text-xs font-semibold text-gray-700 grid gap-1">Length of each
            <select value={minutes} onChange={(e) => setMinutes(e.target.value)} className={input}>{[1, 2, 3, 5].map((m) => <option key={m} value={m}>about {m} min</option>)}</select>
          </label>
          <label className="flex items-center gap-2 text-xs text-gray-800 pb-2"><input type="checkbox" checked={render} onChange={(e) => setRender(e.target.checked)} /> Also queue the videos</label>
          <button type="button" onClick={run} disabled={running} data-testid="gen-go" className="rounded-md px-4 py-2 text-sm font-semibold app-btn-accent disabled:opacity-50">{running ? "Working…" : `Write for ${course.modules.length} modules`}</button>
        </div>
        {log.length > 0 && (
          <ul className="text-xs space-y-1" data-testid="gen-log">
            {log.map((l, i) => <li key={i} className={l.ok ? "text-gray-700" : "text-red-700"}>{l.ok ? "✓" : "✗"} <strong>{l.title}</strong>: {l.text}</li>)}
          </ul>
        )}
        {done && !running && <p className="text-xs text-gray-600" data-testid="gen-done">Finished. Open a module below to read its script.</p>}
      </div>
    </details>
  );
}
