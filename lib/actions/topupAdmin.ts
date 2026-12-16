"use server";

// The Super Admin's price list for top-up packs (Subscription Plans -> Top-up packs). Changing a pack never touches credit already bought:
// a purchase records the size and price it was sold at.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireSuperAdminSession } from "@/lib/authz";
import { saHref } from "@/lib/superAdminPath";
import { TopupPacks, isTopupKind, parsePackForm } from "@/lib/topups";

const back = (q: string) => redirect(saHref(`/super-admin/plans?${q}#topup-packs`));

export async function saveTopupPack(formData: FormData): Promise<void> {
  await requireSuperAdminSession();
  const pack = await TopupPacks.byId(String(formData.get("packId") || ""));
  if (!pack) return back("topupError=" + encodeURIComponent("That pack no longer exists."));
  const p = parsePackForm({ name: formData.get("name"), quantity: formData.get("quantity"), price: formData.get("price") });
  if (!p.ok) return back("topupError=" + encodeURIComponent(p.error));
  await TopupPacks.update(pack.id, { name: p.name, quantity: p.quantity, price_pence: p.price_pence, active: formData.get("active") === "on" });
  revalidatePath("/super-admin/plans");
  return back("topupSaved=1");
}

export async function createTopupPack(formData: FormData): Promise<void> {
  await requireSuperAdminSession();
  const kind = formData.get("kind");
  if (!isTopupKind(kind)) return back("topupError=" + encodeURIComponent("Choose AI actions or avatar minutes."));
  const p = parsePackForm({ name: formData.get("name"), quantity: formData.get("quantity"), price: formData.get("price") });
  if (!p.ok) return back("topupError=" + encodeURIComponent(p.error));
  await TopupPacks.create(kind, { name: p.name, quantity: p.quantity, price_pence: p.price_pence });
  revalidatePath("/super-admin/plans");
  return back("topupSaved=1");
}
