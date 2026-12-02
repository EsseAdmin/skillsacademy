// Public links for marketing a course or one of its modules, with optional campaign tags (UTM) that web analytics understand.
// Pure functions, shared by the admin Promote page, the QR-code route, the promotion email and the public share buttons.

export interface Campaign { source?: string; medium?: string; campaign?: string }

/** A tag value: letters, numbers, dash, underscore, dot and space, at most 50. Anything else is dropped. */
export function cleanTag(raw: unknown): string {
  return String(raw ?? "").replace(/[^A-Za-z0-9_. -]/g, "").replace(/\s+/g, " ").trim().slice(0, 50);
}

/** The public page of a course, optionally with campaign tags and a module anchor. */
export function campaignLink(origin: string, slug: string, courseId: string, c: Campaign = {}, moduleId?: string): string {
  const url = new URL(`/a/${slug}/courses/${courseId}`, origin);
  const source = cleanTag(c.source), medium = cleanTag(c.medium), campaign = cleanTag(c.campaign);
  if (source) url.searchParams.set("utm_source", source);
  if (medium) url.searchParams.set("utm_medium", medium);
  if (campaign) url.searchParams.set("utm_campaign", campaign);
  if (moduleId && /^[A-Za-z0-9_-]{1,64}$/.test(moduleId)) url.hash = `module-${moduleId}`;
  return url.toString();
}

export const SHARE_NETWORKS = ["facebook", "linkedin", "x", "whatsapp", "email"] as const;
export type ShareNetwork = (typeof SHARE_NETWORKS)[number];

/** The address that opens each network's share screen for a link. */
export function shareHref(network: ShareNetwork, url: string, title: string): string {
  const u = encodeURIComponent(url), t = encodeURIComponent(title);
  switch (network) {
    case "facebook": return `https://www.facebook.com/sharer/sharer.php?u=${u}`;
    case "linkedin": return `https://www.linkedin.com/sharing/share-offsite/?url=${u}`;
    case "x": return `https://twitter.com/intent/tweet?url=${u}&text=${t}`;
    case "whatsapp": return `https://wa.me/?text=${t}%20${u}`;
    case "email": return `mailto:?subject=${t}&body=${u}`;
  }
}
