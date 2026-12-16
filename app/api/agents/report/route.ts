import { NextRequest } from "next/server";
import { AgentReports, cleanReport } from "@/lib/agents";
import { done, fail, readJson, requireAgentKey } from "@/lib/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// An agent reports after a run. Body: { agent, title, summary?, kind?, status?, link?, metrics? } (see lib/agents.ts).
export async function POST(req: NextRequest) {
  const denied = await requireAgentKey(req);
  if (denied) return denied;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const c = cleanReport(parsed.body);
  if (!c.ok) return fail(c.error, 400);
  const id = await AgentReports.add(c.report);
  return done({ id });
}
