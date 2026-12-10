// The render worker proves who it is with a bearer token the Super Admin created (lib/avatarStore.ts keeps only its hash).
import { NextRequest, NextResponse } from "next/server";
import { Engine, Jobs, type JobRow } from "@/lib/avatarStore";

export async function workerAllowed(req: NextRequest): Promise<boolean> {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer (\S{1,200})$/i);
  return !!m && (await Engine.tokenOk(m[1]));
}

export const unauthorized = () => NextResponse.json({ error: "Unauthorised" }, { status: 401, headers: { "Cache-Control": "no-store" } });
export const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/** Authenticates the worker and loads the job it says it is working on (which must be one it has claimed). */
export async function workerJob(req: NextRequest, id: string): Promise<{ job: JobRow } | { res: NextResponse }> {
  if (!(await workerAllowed(req))) return { res: unauthorized() };
  const job = await Jobs.byId(id);
  if (!job) return { res: bad("No such job.", 404) };
  if (job.status !== "claimed") return { res: bad(`This job is ${job.status}.`, 409) };
  await Engine.seen({});
  return { job };
}

export async function jsonBody(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const text = await req.text();
    if (text.length > 200_000) return {};
    const v = JSON.parse(text || "{}");
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
