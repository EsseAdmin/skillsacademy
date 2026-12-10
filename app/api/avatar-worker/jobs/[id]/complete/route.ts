import { NextRequest, NextResponse } from "next/server";
import { Jobs } from "@/lib/avatarStore";
import { cleanSceneTimes, readScenes } from "@/lib/avatarRules";
import { workerJob, jsonBody, bad } from "@/lib/avatarWorkerAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const r = await workerJob(req, (await ctx.params).id);
  if ("res" in r) return r.res;
  const b = await jsonBody(req);
  const duration = Number(b.duration_seconds);
  const bytes = Number(b.bytes);
  if (!Number.isFinite(duration) || duration <= 0 || duration > 7200) return bad("duration_seconds is missing or out of range.");
  if (!Number.isInteger(bytes) || bytes <= 0) return bad("bytes is missing.");
  const times = cleanSceneTimes(b.scenes, readScenes(r.job.scenes_json).length, duration);
  const res = await Jobs.complete(r.job.id, { duration, bytes, sceneTimes: times });
  if (!res.ok) return bad(res.error, 422);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
