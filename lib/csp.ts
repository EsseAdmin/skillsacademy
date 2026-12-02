// Content-Security-Policy for pages. Every page response gets its own random nonce: only scripts that carry it (the ones Next.js
// itself adds, and the scripts those load) may run, so a script injected into a page by mistake or by an attacker is blocked
// by the browser. Next.js reads the nonce from the request's own CSP header and stamps it on its scripts automatically; this
// works because every page here is rendered on demand (a prerendered page has no per-request nonce to stamp).
export function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function buildCsp(nonce: string, dev = process.env.NODE_ENV !== "production"): string {
  return [
    // 'strict-dynamic' lets the nonced Next.js scripts load their own chunks; 'self' is only a fallback for very old browsers.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // No inline event-handler attributes (onclick="…") anywhere: React attaches its handlers from script.
    "script-src-attr 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
}

// CSP_SCRIPTS picks how the policy is applied, so a bad deploy can be backed out without a code change:
//   (unset)      enforce it (the default)
//   report-only  the browser only reports violations in its console and blocks nothing
//   off          no script policy at all
export type CspMode = "enforce" | "report-only" | "off";
export function cspMode(raw = process.env.CSP_SCRIPTS): CspMode {
  const v = String(raw || "").trim().toLowerCase();
  return v === "off" ? "off" : v === "report-only" ? "report-only" : "enforce";
}
