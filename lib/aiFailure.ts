// What went wrong with an AI call, in words the academy admin can act on. The Anthropic SDK's errors carry an HTTP status and a
// type; our own checks add "the answer was cut off" and "the answer wasn't usable". Matched by shape (not by importing the SDK) so
// this stays importable anywhere. The technical detail goes to the server log, never to the screen.
import { isAiLimitError, aiLimitMessage } from "@/lib/aiUsage";
import { isAiTimeout } from "@/lib/aiErrors";

/** The model stopped because it hit the length limit, so the answer is incomplete. */
export class AiTruncatedError extends Error {
  constructor(what: string) {
    super(`The AI's answer for ${what} was cut off (it hit the output limit).`);
    this.name = "AiTruncatedError";
  }
}
/** The model answered, but with nothing the app can use. */
export class AiInvalidContentError extends Error {
  constructor(what: string) {
    super(`The AI's answer for ${what} was empty or invalid.`);
    this.name = "AiInvalidContentError";
  }
}

export type AiFailureKind = "limit" | "timeout" | "busy" | "unavailable" | "auth" | "model" | "credit" | "rejected" | "truncated" | "invalid" | "unknown";

export interface AiFailure {
  kind: AiFailureKind;
  /** Safe to show to the person. */
  message: string;
  /** Worth trying again straight away (a busy or briefly unavailable service, a timeout). */
  transient: boolean;
  /** One line for the server log. */
  log: string;
}

const statusOf = (err: unknown): number | undefined => {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === "number" ? s : undefined;
};
const textOf = (err: unknown): string => String((err as Error | null)?.message ?? err ?? "");

export function describeAiFailure(err: unknown): AiFailure {
  const text = textOf(err);
  const status = statusOf(err);
  const log = `${(err as Error | null)?.name ?? "Error"}${status ? ` (HTTP ${status})` : ""}: ${text.slice(0, 300)}`;
  if (isAiLimitError(err)) return { kind: "limit", message: aiLimitMessage(err), transient: false, log };
  if (isAiTimeout(err) || /not enough time/i.test(text)) return { kind: "timeout", message: "The AI took too long to write one of the files. Press “Try again”.", transient: true, log };
  if ((err as Error | null)?.name === "AiTruncatedError") return { kind: "truncated", message: "The AI ran out of room while writing one of the files. Press “Try again”, or ask for something shorter.", transient: false, log };
  if ((err as Error | null)?.name === "AiInvalidContentError") return { kind: "invalid", message: "The AI's answer for one of the files wasn't usable. Press “Try again”.", transient: true, log };
  if (/credit balance|billing|payment required/i.test(text) || status === 402) return { kind: "credit", message: "The platform's AI account has run out of credit. The platform administrator needs to top it up, then press “Try again”.", transient: false, log };
  if (status === 429) return { kind: "busy", message: "The AI service is busy (too many requests at once). Wait a minute, then press “Try again”.", transient: true, log };
  if (status === 401 || status === 403) return { kind: "auth", message: "The platform's AI key isn't being accepted. The platform administrator needs to check the Anthropic API key.", transient: false, log };
  if (status === 404) return { kind: "model", message: "The AI model the platform is set to use isn't available to its AI account. The platform administrator needs to check the model setting.", transient: false, log };
  if (status === 400 || status === 413 || status === 422) return { kind: "rejected", message: "The AI refused the request for one of the files. Press “Try again”; if it keeps happening, tell the platform administrator.", transient: false, log };
  if (status && status >= 500) return { kind: "unavailable", message: "The AI service is briefly unavailable. Wait a minute, then press “Try again”.", transient: true, log };
  if (/connection error|ECONNRESET|ENOTFOUND|ETIMEDOUT|fetch failed/i.test(text)) return { kind: "unavailable", message: "The connection to the AI service dropped. Press “Try again”.", transient: true, log };
  return { kind: "unknown", message: "The AI couldn't produce usable content for one of the files. Press “Try again”.", transient: false, log };
}
