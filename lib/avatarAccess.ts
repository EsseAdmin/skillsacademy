// Who may have avatars: only academies on a plan that includes them (see lib/planFeatures.ts). Every screen, server action and route that
// makes or shows an avatar asks this, so a locked screen is never the only guard.
import { Academies, Plans } from "@/lib/queries";
import { planHasAvatars } from "@/lib/planFeatures";

export async function academyHasAvatars(academyId: string): Promise<boolean> {
  const academy = await Academies.byId(academyId);
  if (!academy) return false;
  return planHasAvatars((await Plans.byId(academy.plan_id))?.key);
}
