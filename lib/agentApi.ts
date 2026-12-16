// Shared by the three /api/agents routes: checks the access key (throttling wrong guesses), reads a size-limited JSON body
// and answers in one consistent shape.
import { NextRequest, NextResponse } from "next/server";
import { AgentTokens, bearerFrom } from "@/lib/agents";
import { bucketKey, isLimited, recordAttempt } from "@/lib/rateLimit";
import { ensureSchema } from "@/lib/db";

export const MAX_BODY_BYTES = 100_000;

export const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: { "cache-control": "no-store" } });
export const done = (data: Record<string, unknown>) => NextResponse.json({ ok: true, ...data }, { headers: { "cache-control": "no-store" } });

/** Returns an error response when the caller is not allowed in, or null when the key is good. */
export async function requireAgentKey(req: NextRequest): Promise<NextResponse | null> {
  await ensureSchema();
  const ip = req.headers.get("x-nf-client-connection-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  const bucket = bucketKey("agent-api", ip);
  if (await isLimited(bucket, 30, 900)) return fail("Too many wrong keys. Try again in a few minutes.", 429);
  if (!(await AgentTokens.verify(bearerFrom(req.headers.get("authorization"))))) {
    await recordAttempt(bucket);
    return fail("Unauthorised: send 'Authorization: Bearer <agent key>'.", 401);
  }
  return null;
}

export async function readJson(req: NextRequest): Promise<{ ok: true; body: unknown } | { ok: false; res: NextResponse }> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return { ok: false, res: fail("Body too large.", 413) };
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, res: fail("Body must be valid JSON.", 400) };
  }
}
