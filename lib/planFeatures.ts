// Which subscription plans include which academy features. Kept in one place so the screens, the server actions and the
// routes all agree (a locked screen alone is never the only guard: the action or route checks it too).
//
//   Starter              — emailing learners, everything else on the platform
//   Growth, Enterprise   — + marketing tools: Promote page (share links, QR codes, promotion emails) and share buttons on public course pages

const PROMOTION_PLANS = new Set(["growth", "enterprise"]);

export function planHasPromotion(planKey: string | null | undefined): boolean {
  return !!planKey && PROMOTION_PLANS.has(planKey);
}

export const PROMOTION_UPGRADE_MESSAGE = "Promotion tools are included in the Growth and Enterprise plans. Upgrade from Billing to unlock them.";

// Avatars (Digital Tutor: a presenter on courses and modules, the videos, and live questions) are a Growth and Enterprise feature.
const AVATAR_PLANS = new Set(["growth", "enterprise"]);

export function planHasAvatars(planKey: string | null | undefined): boolean {
  return !!planKey && AVATAR_PLANS.has(planKey);
}

export const AVATAR_UPGRADE_MESSAGE = "Avatars on courses and modules are included in the Growth and Enterprise plans. Upgrade from Billing to unlock them.";
