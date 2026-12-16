import { NextRequest } from "next/server";
import { MarketInsights, cleanInsights } from "@/lib/agents";
import { done, fail, readJson, requireAgentKey } from "@/lib/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// An agent adds market findings. Body: { agent, items: [{ headline, segment?, topic?, detail?, impact?, source_url? }] } (up to 20).
export async function POST(req: NextRequest) {
  const denied = await requireAgentKey(req);
  if (denied) return denied;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const c = cleanInsights(parsed.body);
  if (!c.ok) return fail(c.error, 400);
  const saved = await MarketInsights.addMany(c.agent_key, c.items);
  return done({ saved });
}
