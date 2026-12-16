"use server";

import { redirect } from "next/navigation";
import { requireSuperAdminSession } from "@/lib/authz";
import { saHref } from "@/lib/superAdminPath";
import { ArticleReaders } from "@/lib/articleReaders";

/** Deletes a registered reader. Their browser loses access to the full articles at once; they can register again. */
export async function removeReader(formData: FormData) {
  await requireSuperAdminSession();
  await ArticleReaders.remove(String(formData.get("id") ?? ""));
  redirect(saHref(`/super-admin/readers?ok=${encodeURIComponent("Reader deleted.")}`));
}
