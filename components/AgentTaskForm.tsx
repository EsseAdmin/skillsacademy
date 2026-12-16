"use client";

import { useActionState } from "react";
import { createAgentTask } from "@/lib/actions/agents";

const input = "w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm font-normal bg-white";
const label = "text-xs font-semibold text-gray-600 grid gap-1.5";

// Super Admin -> Agents: gives an agent a job. The agent fetches it the next time it runs.
export default function AgentTaskForm({ agents }: { agents: { key: string; name: string }[] }) {
  const [state, formAction, pending] = useActionState(createAgentTask, undefined);
  return (
    <form action={formAction} className="grid gap-4" data-testid="agent-task-form" key={state?.ok ? "sent" : "editing"}>
      <div className="grid gap-4 md:grid-cols-3">
        <label className={label}>
          Agent
          <select name="agent" required className={input} data-testid="agent-task-agent">
            {agents.map((a) => <option key={a.key} value={a.key}>{a.name}</option>)}
          </select>
        </label>
        <label className={label}>
          Priority
          <select name="priority" defaultValue="normal" className={input} data-testid="agent-task-priority">
            <option value="high">High</option>
            <option value="normal">Normal</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label className={label}>
          Due date (optional)
          <input name="due" type="date" className={input} data-testid="agent-task-due" />
        </label>
      </div>
      <label className={label}>
        Task
        <input name="title" required maxLength={200} placeholder="For example: find 10 charities with 50+ volunteers in the North West" className={input} data-testid="agent-task-title" />
      </label>
      <label className={label}>
        Details (optional)
        <textarea name="details" rows={3} maxLength={3000} className={input} data-testid="agent-task-details" />
      </label>
      {state?.error && <p role="alert" className="text-sm text-red-600" data-testid="agent-task-error">{state.error}</p>}
      {state?.ok && <p className="text-sm text-emerald-700" data-testid="agent-task-done">Task added. The agent picks it up the next time it runs.</p>}
      <div>
        <button type="submit" disabled={pending} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold" data-testid="agent-task-save">
          {pending ? "Adding…" : "Assign task"}
        </button>
      </div>
    </form>
  );
}
