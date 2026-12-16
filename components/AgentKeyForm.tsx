"use client";

import { useActionState } from "react";
import { createAgentKey } from "@/lib/actions/agents";

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm font-normal";

// Super Admin -> Agents: makes an access key. The full key appears once, right here.
export default function AgentKeyForm() {
  const [state, formAction, pending] = useActionState(createAgentKey, undefined);
  return (
    <form action={formAction} className="grid gap-3" data-testid="agent-key-form">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
          Name for this key
          <input name="label" defaultValue="Scheduled agents" maxLength={80} className={input} data-testid="agent-key-label" />
        </label>
        <button type="submit" disabled={pending} className="app-btn-primary rounded-md px-4 py-2 text-sm font-semibold" data-testid="agent-key-create">
          {pending ? "Making…" : "Make a new key"}
        </button>
      </div>
      {state?.ok && state.token && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm" data-testid="agent-key-shown">
          <p className="font-semibold text-amber-900 mb-1">Copy this key now. It is shown only once.</p>
          <code className="block break-all rounded bg-white border border-amber-200 px-3 py-2 text-xs select-all" data-testid="agent-key-value">{state.token}</code>
          <p className="text-amber-800 mt-2">Anyone with this key can send reports and read tasks, nothing else. If it leaks, revoke it below and make another.</p>
        </div>
      )}
    </form>
  );
}
