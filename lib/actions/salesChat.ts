"use server";

// The website assistant for visitors on the public pages (no sign-in). Read-only: it answers and links, it never changes anything.
// Its cost is protected by a per-visitor hourly limit and a daily total of its own (lib/aiUsage.ts, kind "sales"); past either limit,
// or with no AI key, or when the AI is slow, the visitor still gets an answer from the built-in answers.
import { headers } from "next/headers";
import { isAiConfigured } from "@/lib/ai";
import { allowPublicAiCall } from "@/lib/aiUsage";
import { loadSalesFacts } from "@/lib/salesGuide";
import { answerFromFaq, askSales, cleanSalesHistory, SALES_PER_VISITOR_PER_HOUR, SALES_PER_DAY_TOTAL, type SalesAnswer } from "@/lib/aiSales";

export type SalesResult = { ok: true; answer: SalesAnswer } | { ok: false; error: string };

export async function askSalesAssistant(rawHistory: unknown): Promise<SalesResult> {
  const history = cleanSalesHistory(rawHistory);
  if (history.length === 0) return { ok: false, error: "Type a question first." };
  const question = history[history.length - 1].text;
  const facts = await loadSalesFacts();
  if (!isAiConfigured()) return { ok: true, answer: answerFromFaq(facts, question) };

  const hdrs = await headers();
  const ip = hdrs.get("x-nf-client-connection-ip") || (hdrs.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  if (!(await allowPublicAiCall(ip, { kind: "sales", perHour: SALES_PER_VISITOR_PER_HOUR, perDay: SALES_PER_DAY_TOTAL }))) {
    return { ok: true, answer: answerFromFaq(facts, question, "You've asked a lot of questions in a short time, so here is what I can tell you.") };
  }
  try {
    return { ok: true, answer: await askSales(facts, history) };
  } catch (err) {
    console.error("[sales-chat] question failed:", err instanceof Error ? err.message : err);
    return { ok: true, answer: answerFromFaq(facts, question, "I couldn't get a full answer just now, so here is what I can tell you.") };
  }
}
