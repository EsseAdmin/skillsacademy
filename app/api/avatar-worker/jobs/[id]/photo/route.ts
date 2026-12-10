import { NextRequest, NextResponse } from "next/server";
import { TutorPhotos } from "@/lib/avatarPhotos";
import { readFile } from "@/lib/storage";
import { mimeTypeForPath } from "@/lib/mime";
import { workerJob, bad } from "@/lib/avatarWorkerAuth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const r = await workerJob(req, (await ctx.params).id);
  if ("res" in r) return r.res;
  const p = await TutorPhotos.byId(r.job.photo_id);
  if (!p) return bad("The photo no longer exists.", 404);
  const buf = await readFile(p.file_path);
  if (!buf) return bad("The photo file is missing.", 404);
  return new NextResponse(new Uint8Array(buf), { headers: { "Content-Type": mimeTypeForPath(p.file_path), "Content-Length": String(buf.length), "Cache-Control": "no-store" } });
}
