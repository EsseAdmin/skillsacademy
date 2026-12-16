"use client";

import { useFormStatus } from "react-dom";

export default function InsightsRunButton({ label = "Analyse my learners" }: { label?: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold disabled:opacity-60" data-testid="insights-run">
      {pending ? "Analysing… this can take up to a minute" : label}
    </button>
  );
}
