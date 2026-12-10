"use server";

// The learner's live conversation with a course presenter (a real-human library avatar). The browser gets a short-lived token to
// show the face; every answer is written here from the course notes and the browser only passes it to the avatar to speak.
import { requireTenantSession } from "@/lib/authz";
import { Live } from "@/lib/avatarStore";
import { answerLiveQuestion, startLive, type LiveAnswer } from "@/lib/avatarLive";

export type StartLiveResult = { ok: true; liveId: string; token: string; maxSeconds: number; name: string } | { ok: false; error: string };

export async function startLiveSession(slug: string, courseId: string): Promise<StartLiveResult> {
  const session = await requireTenantSession(slug, ["LEARNER"]);
  return startLive({ academyId: session.academyId!, courseId: String(courseId), userId: session.userId });
}

export async function answerLive(slug: string, liveId: string, rawQuestion: string, rawHistory: { q: string; a: string }[] = []): Promise<LiveAnswer> {
  const session = await requireTenantSession(slug, ["LEARNER"]);
  return answerLiveQuestion({ academyId: session.academyId!, userId: session.userId, liveId: String(liveId), question: String(rawQuestion ?? ""), history: rawHistory });
}

/** The browser says goodbye (or the time ran out): the seconds used are booked once. */
export async function endLiveSession(slug: string, liveId: string): Promise<{ seconds: number }> {
  const session = await requireTenantSession(slug, ["LEARNER"]);
  const row = await Live.byId(String(liveId));
  if (!row || row.user_id !== session.userId || row.academy_id !== session.academyId) return { seconds: 0 };
  const used = await Live.end(row.id);
  return { seconds: used ?? row.seconds ?? 0 };
}
