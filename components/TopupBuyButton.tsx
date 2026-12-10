"use client";

import { useActionState } from "react";
import type { TopupState } from "@/lib/actions/topups";

export default function TopupBuyButton({ action, label, testId }: { action: (prev: TopupState, formData: FormData) => Promise<TopupState>; label: string; testId: string }) {
  const [state, formAction, pending] = useActionState(action, undefined);
  return (
    <form action={formAction} className="grid gap-1">
      <button type="submit" disabled={pending} className="app-btn-primary rounded-md px-4 py-2 text-sm font-semibold disabled:opacity-60" data-testid={testId}>
        {pending ? "Opening Stripe…" : label}
      </button>
      {state?.error && <p className="text-xs text-red-600" role="alert">{state.error}</p>}
    </form>
  );
}
