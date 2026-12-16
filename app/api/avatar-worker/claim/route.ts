import { NextRequest, NextResponse } from "next/server";
import { Engine, Jobs } from "@/lib/avatarStore";
import { readScenes } from "@/lib/avatarRules";
import { workerAllowed, unauthorized, jsonBody } from "@/lib/avatarWorkerAuth";

export const dynamic = "force-dynamic";

// The render worker asks for work here (and tells us it is alive, which voices it has, and the longest video it will make).
// 200 + a job, or 204 when there is nothing to do. The job's photo is fetched separately, with the same token.
export async function POST(req: NextRequest) {
  if (!(await workerAllowed(req))) return unauthorized();
  const b = await jsonBody(req);
  await Engine.seen({ worker: b.worker, version: b.version, engine: b.engine, voices: b.voices, maxSeconds: b.max_seconds });
  const job = await Jobs.claimNext();
  if (!job) {
    await Jobs.purgeOldAnswers().catch(() => {});
    return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  return NextResponse.json(
    {
      job: {
        id: job.id,
        kind: job.kind,
        scenes: readScenes(job.scenes_json).map((s) => ({ title: s.title, text: s.text })),
        voice: job.voice,
        language: job.language,
        est_seconds: job.est_seconds,
        photo_path: `/api/avatar-worker/jobs/${job.id}/photo`,
        attempt: job.attempts,
      },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
