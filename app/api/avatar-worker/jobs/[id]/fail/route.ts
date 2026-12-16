import { NextRequest, NextResponse } from "next/server";
import { Jobs } from "@/lib/avatarStore";
import { workerJob, jsonBody } from "@/lib/avatarWorkerAuth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const r = await workerJob(req, (await ctx.params).id);
  if ("res" in r) return r.res;
  const b = await jsonBody(req);
  await Jobs.fail(r.job.id, String(b.error ?? ""), b.retryable === true);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
