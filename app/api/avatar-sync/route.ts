import { NextRequest, NextResponse } from "next/server";
import { advanceAnamJobs } from "@/lib/avatarAnam";
import { settleStaleLive } from "@/lib/avatarLive";
import { tokenMatches } from "@/lib/cronToken";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Called every minute by netlify/functions/avatar-sync.mjs: moves the hosted avatar renders along (submits queued ones, finishes
// completed ones) and settles live conversations that were never closed. Requires "Authorization: Bearer <token>" (lib/cronToken.ts).
async function handle(req: NextRequest) {
  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : null;
  if (!tokenMatches(token)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  const looked = await advanceAnamJobs(30);
  const settled = await settleStaleLive();
  return NextResponse.json({ ok: true, looked, settled });
}

export const GET = handle;
export const POST = handle;
