"use server";

import { revalidatePath } from "next/cache";
import { requireSuperAdminSession } from "@/lib/authz";
import { AgentTasks, AgentTokens } from "@/lib/agents";

export type AgentKeyState = { ok?: boolean; token?: string; error?: string } | undefined;
export type AgentTaskState = { ok?: boolean; error?: string } | undefined;

const refresh = () => revalidatePath("/super-admin/agents");

/** Makes an access key for the agents. The key is returned once, here, and only its hash is stored. */
export async function createAgentKey(_prev: AgentKeyState, formData: FormData): Promise<AgentKeyState> {
  await requireSuperAdminSession();
  const label = String(formData.get("label") || "").trim() || "Agents";
  const { token } = await AgentTokens.create(label);
  refresh();
  return { ok: true, token };
}

export async function revokeAgentKey(formData: FormData) {
  await requireSuperAdminSession();
  await AgentTokens.revoke(String(formData.get("id") || ""));
  refresh();
}

export async function createAgentTask(_prev: AgentTaskState, formData: FormData): Promise<AgentTaskState> {
  await requireSuperAdminSession();
  const r = await AgentTasks.create({
    agent_key: String(formData.get("agent") || ""),
    title: String(formData.get("title") || ""),
    details: String(formData.get("details") || ""),
    priority: String(formData.get("priority") || "normal"),
    due_date: String(formData.get("due") || ""),
  });
  if (!r.ok) return { error: r.error };
  refresh();
  return { ok: true };
}

export async function setAgentTaskStatus(formData: FormData) {
  await requireSuperAdminSession();
  await AgentTasks.adminSetStatus(String(formData.get("id") || ""), String(formData.get("status") || ""));
  refresh();
}
