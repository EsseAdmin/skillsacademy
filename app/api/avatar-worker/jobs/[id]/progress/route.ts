import { NextRequest, NextResponse } from "next/server";
import { Jobs } from "@/lib/avatarStore";
import { workerJob, jsonBody } from "@/lib/avatarWorkerAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const r = await workerJob(req, (await ctx.params).id);
  if ("res" in r) return r.res;
  const b = await jsonBody(req);
  const ok = await Jobs.progress(r.job.id, Number(b.progress), String(b.stage ?? ""));
  return NextResponse.json({ ok }, { headers: { "Cache-Control": "no-store" } });
}
