import { redirect } from "next/navigation";
import { getSession, SessionPayload } from "./auth";
import type { Role } from "./queries";
import { saHref } from "@/lib/superAdminPath";
import { learnerMustVerify, verifyNeededPath } from "@/lib/learnerAccess";

export async function requireTenantSession(slug: string, roles: Role[]): Promise<SessionPayload> {
  const session = await getSession();
  if (!session || session.academySlug !== slug || !roles.includes(session.role)) {
    redirect(`/a/${slug}/login`);
  }
  // A learner who registered themselves can't use any course, module or learner page until their email is verified.
  if (session.role === "LEARNER" && (await learnerMustVerify(session))) redirect(verifyNeededPath(slug));
  return session;
}

export async function requireSuperAdminSession(): Promise<SessionPayload> {
  const session = await getSession();
  if (!session || session.role !== "SUPER_ADMIN") {
    redirect(saHref("/super-admin/login"));
  }
  return session;
}

export async function requireAnyTenantSession(roles: Role[]): Promise<SessionPayload> {
  const session = await getSession();
  if (!session || !session.academyId || !roles.includes(session.role)) {
    redirect("/login");
  }
  if (session.role === "LEARNER" && (await learnerMustVerify(session))) redirect(verifyNeededPath(session.academySlug || ""));
  return session;
}
