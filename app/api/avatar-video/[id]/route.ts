import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { Jobs, type JobRow } from "@/lib/avatarStore";
import { Anam } from "@/lib/anamApi";
import { exec } from "@/lib/db";
import { mayWatch } from "@/lib/avatarService";
import { parseRange, partsForRange, PART_SIZE } from "@/lib/avatarRules";

export const dynamic = "force-dynamic";

// Streams a finished avatar video with HTTP range support (so it seeks), at most one stored piece (4 MiB) per reply so it fits a serverless
// response. Only people who may watch it get it: staff and enrolled learners of the academy (an answer clip: its asker and staff).
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const job = await Jobs.byId(id);
  if (!job || job.status !== "done") return notFound();
  const session = await getSession().catch(() => null);
  if (!(await mayWatch(session, job))) return notFound();

  if (job.provider === "anam") return streamFromProvider(req, job);

  const parts = await Jobs.parts(id);
  const sizes = parts.map((p) => p.bytes);
  const total = sizes.reduce((n, x) => n + x, 0);
  if (total === 0) return notFound();
  const range = parseRange(req.headers.get("range"), total, PART_SIZE);
  if (range === "unsatisfiable") return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
  const want = range === "none" ? { start: 0, end: Math.min(total, PART_SIZE) - 1 } : range;
  const pieces = partsForRange(sizes, want);
  const chunks: Buffer[] = [];
  for (const p of pieces) {
    const buf = await Jobs.readPart(id, p.idx);
    if (!buf) return notFound();
    chunks.push(buf.subarray(p.from, p.to + 1));
  }
  const body = Buffer.concat(chunks);
  const whole = range === "none" && total <= PART_SIZE;
  const headers: Record<string, string> = {
    "Content-Type": "video/mp4",
    "Content-Length": String(body.length),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
  if (whole) return new NextResponse(new Uint8Array(body), { status: 200, headers });
  headers["Content-Range"] = `bytes ${want.start}-${want.start + body.length - 1}/${total}`;
  return new NextResponse(new Uint8Array(body), { status: 206, headers });
}

// ---- a video the hosted avatar service made: its file stays there and is streamed through here (so access is checked by us, the
// provider's one-hour link is never given to the browser, and each reply stays within a serverless response's size).
const urlCache = new Map<string, { url: string; until: number }>();
const URL_TTL_MS = 40 * 60_000;

async function providerUrl(job: JobRow, fresh = false): Promise<string | null> {
  const hit = urlCache.get(job.id);
  if (!fresh && hit && hit.until > Date.now()) return hit.url;
  if (!job.provider_ref) return null;
  const v = await Anam.getVideo(job.provider_ref).catch(() => null);
  const url = v?.status === "completed" && v.content?.available !== false ? v.content?.url ?? null : null;
  if (url) urlCache.set(job.id, { url, until: Date.now() + URL_TTL_MS });
  return url;
}

async function streamFromProvider(req: NextRequest, job: JobRow) {
  const gone = () => NextResponse.json({ error: "This video is no longer available." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  let url = await providerUrl(job);
  if (!url) return gone();
  let total = job.video_bytes ?? 0;
  const upstream = async (range: string) => {
    let r = await fetch(url!, { headers: { Range: range }, cache: "no-store" });
    if (r.status === 403 || r.status === 401) {
      // the link expired: get a fresh one once
      const again = await providerUrl(job, true);
      if (!again) return null;
      url = again;
      r = await fetch(url, { headers: { Range: range }, cache: "no-store" });
    }
    return r;
  };
  if (!total) {
    const probe = await upstream("bytes=0-0");
    const m = probe?.headers.get("content-range")?.match(/\/(\d+)$/);
    total = m ? Number(m[1]) : Number(probe?.headers.get("content-length") ?? 0);
    if (probe?.body) await probe.body.cancel().catch(() => {});
    if (!(total > 0)) return gone();
    await exec("UPDATE avatar_jobs SET video_bytes = $1 WHERE id = $2", [total, job.id]).catch(() => {});
  }
  const range = parseRange(req.headers.get("range"), total, PART_SIZE);
  if (range === "unsatisfiable") return new NextResponse(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
  const want = range === "none" ? { start: 0, end: Math.min(total, PART_SIZE) - 1 } : range;
  const r = await upstream(`bytes=${want.start}-${want.end}`);
  if (!r || !(r.status === 206 || r.status === 200)) return gone();
  let body = Buffer.from(await r.arrayBuffer());
  // a provider that ignores Range sends the whole file: cut the piece out ourselves
  if (r.status === 200) body = body.subarray(want.start, want.end + 1);
  const headers: Record<string, string> = {
    "Content-Type": "video/mp4",
    "Content-Length": String(body.length),
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };
  if (range === "none" && total <= PART_SIZE) return new NextResponse(new Uint8Array(body), { status: 200, headers });
  headers["Content-Range"] = `bytes ${want.start}-${want.start + body.length - 1}/${total}`;
  return new NextResponse(new Uint8Array(body), { status: 206, headers });
}
