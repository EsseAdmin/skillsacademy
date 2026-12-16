import { NextRequest, NextResponse } from "next/server";
import { Jobs } from "@/lib/avatarStore";
import { MAX_PART_BYTES, MAX_PARTS, MAX_VIDEO_BYTES } from "@/lib/avatarRules";
import { workerJob, bad } from "@/lib/avatarWorkerAuth";

export const dynamic = "force-dynamic";

// The worker sends the finished MP4 in pieces of 4 MiB: PUT ?part=0, ?part=1 ... A serverless request body can't carry a whole video.
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const r = await workerJob(req, (await ctx.params).id);
  if ("res" in r) return r.res;
  const idx = Number(new URL(req.url).searchParams.get("part"));
  if (!Number.isInteger(idx) || idx < 0 || idx >= MAX_PARTS) return bad("Bad part number.");
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length === 0) return bad("Empty piece.");
  if (buf.length > MAX_PART_BYTES) return bad("That piece is too large.", 413);
  // The first piece of an MP4 has the 'ftyp' box at byte 4: refuse anything that isn't one.
  if (idx === 0 && buf.subarray(4, 8).toString("latin1") !== "ftyp") return bad("The video must be an MP4 file.", 415);
  const have = (await Jobs.parts(r.job.id)).filter((p) => p.idx !== idx).reduce((n, p) => n + p.bytes, 0);
  if (have + buf.length > MAX_VIDEO_BYTES) return bad("The video is too large.", 413);
  await Jobs.addPart(r.job.id, idx, buf);
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
