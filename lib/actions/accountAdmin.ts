"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdminSession } from "@/lib/authz";
import { Academies, PlatformSettings } from "@/lib/queries";
import { stopStripeBilling } from "@/lib/billingCancel";
import { logIntegrationEvent } from "@/lib/integrationLog";
import { Accounts, MAX_ACADEMY_LIMIT } from "@/lib/accounts";
import { saHref } from "@/lib/superAdminPath";

// Super Admin -> Accounts: switch an account off/on, give one its own academy limit, set the default limit for everyone.

export async function setAccountActive(accountId: string, formData: FormData) {
  await requireSuperAdminSession();
  await Accounts.setActive(accountId, String(formData.get("active") || "") === "1");
  revalidatePath(saHref("/super-admin/accounts"));
}

function limitOf(raw: FormDataEntryValue | null): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const n = parseInt(s, 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_ACADEMY_LIMIT) : null;
}

export async function setAccountLimit(accountId: string, formData: FormData) {
  await requireSuperAdminSession();
  await Accounts.setLimit(accountId, limitOf(formData.get("limit"))); // empty = use the platform default
  revalidatePath(saHref("/super-admin/accounts"));
}

export async function setDefaultAcademyLimit(formData: FormData) {
  await requireSuperAdminSession();
  const n = limitOf(formData.get("limit"));
  if (n) await PlatformSettings.set("max_academies_per_account", String(n));
  revalidatePath(saHref("/super-admin/accounts"));
}

/**
 * Permanently deletes an account and every academy under it (live or already deleted): their courses, learners, files records and
 * data go for good and nothing can be restored. Each academy's Stripe subscription is ended first; if any can't be stopped nothing
 * more is deleted, so no one keeps being charged for an academy that no longer exists. The Super Admin must type the account number.
 */
export async function deleteAccount(accountId: string, formData: FormData) {
  await requireSuperAdminSession();
  const back = (q: string) => redirect(saHref(`/super-admin/accounts?${q}`));
  const account = await Accounts.byId(accountId);
  if (!account) back("error=not_found");
  const typed = String(formData.get("confirm") || "").trim().toUpperCase();
  if (typed !== account!.account_number.toUpperCase()) back(`error=confirm&account=${encodeURIComponent(account!.account_number)}`);

  const academies = await Accounts.academiesInclDeleted(account!.id);
  for (const academy of academies) {
    const result = await stopStripeBilling(academy, "immediately");
    if (!result.ok) {
      await logIntegrationEvent({
        kind: "stripe",
        level: "error",
        message: `Deleting account ${account!.account_number} stopped: the Stripe subscription for academy "${academy.slug}" could not be cancelled, so nothing further was deleted.`,
        detail: result.error ?? "Unknown error",
      });
      back(`error=billing_not_stopped&account=${encodeURIComponent(account!.account_number)}&academy=${encodeURIComponent(academy.slug)}`);
    }
  }
  try {
    for (const academy of academies) await Academies.permanentlyDelete(academy.id);
    await Accounts.deleteRow(account!.id);
  } catch (err) {
    console.error(`[superadmin] deleting account ${account!.account_number} failed:`, err);
    await logIntegrationEvent({
      kind: "stripe",
      level: "error",
      message: `Deleting account ${account!.account_number} failed part-way: some academies may already be erased. Try again.`,
      detail: (err as Error)?.message?.slice(0, 500),
    });
    back(`error=delete_failed&account=${encodeURIComponent(account!.account_number)}`);
  }
  console.log(`[superadmin] account ${account!.account_number} and ${academies.length} academies permanently deleted`);
  revalidatePath(saHref("/super-admin/accounts"));
  revalidatePath(saHref("/super-admin/academies"));
  revalidatePath(saHref("/super-admin"));
  back(`deleted=${encodeURIComponent(account!.account_number)}&n=${academies.length}`);
}
