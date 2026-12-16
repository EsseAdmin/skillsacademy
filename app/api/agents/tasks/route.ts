import { NextRequest } from "next/server";
import { AgentTasks, agentByKey, AGENT_KEYS } from "@/lib/agents";
import { done, fail, readJson, requireAgentKey } from "@/lib/agentApi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/agents/tasks?agent=prospect_pack -> the jobs the Super Admin has given this agent (open, in progress or blocked).
export async function GET(req: NextRequest) {
  const denied = await requireAgentKey(req);
  if (denied) return denied;
  const agent = req.nextUrl.searchParams.get("agent") || "";
  if (!agentByKey(agent)) return fail(`Unknown agent. Use one of: ${AGENT_KEYS.join(", ")}.`, 400);
  const tasks = await AgentTasks.fetchForAgent(agent);
  return done({
    tasks: tasks.map((t) => ({ id: t.id, title: t.title, details: t.details, priority: t.priority, due_date: t.due_date, status: t.status, note: t.agent_note })),
  });
}

// POST { agent, id, status: "in_progress" | "blocked" | "done", note? } -> the agent reports on one of its tasks.
export async function POST(req: NextRequest) {
  const denied = await requireAgentKey(req);
  if (denied) return denied;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const b = (parsed.body && typeof parsed.body === "object" ? parsed.body : {}) as Record<string, unknown>;
  const agent = typeof b.agent === "string" ? b.agent : "";
  if (!agentByKey(agent)) return fail(`Unknown agent. Use one of: ${AGENT_KEYS.join(", ")}.`, 400);
  if (typeof b.id !== "string" || !b.id) return fail("Send the task id.", 400);
  const r = await AgentTasks.agentUpdate(b.id, agent, b.status, b.note);
  return r.ok ? done({}) : fail(r.error, r.code);
}
