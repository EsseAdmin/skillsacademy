import type { NextConfig } from "next";

// Sent with every response. The Content-Security-Policy is deliberately partial: it blocks plugins, base-tag hijacking and
// framing by other sites, but does not restrict script sources because the pages use inline scripts that would need
// per-request nonces first (and SCORM packages run their own code from this origin). form-action is left open on purpose:
// Chrome also applies it to redirects after a form post, which would block the hand-off to the payment page.
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "Content-Security-Policy", value: "object-src 'none'; base-uri 'self'; frame-ancestors 'self'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
];

const nextConfig: NextConfig = {
  serverExternalPackages: [],
  poweredByHeader: false,
  experimental: {
    serverActions: {
      bodySizeLimit: "25mb",
      // A page opened on www.skillacademies.ai (before it redirects) may post its forms to the main domain.
      allowedOrigins: ["skillacademies.ai", "www.skillacademies.ai"],
    },
  },
  // The usual ways a bookmark or a hand-typed URL asks for the landing page (were netlify.toml redirects).
  async redirects() {
    return ["/home", "/index", "/index.html"].map((source) => ({ source, destination: "/", permanent: true }));
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The public marketing pages read nothing from the visitor's session, so Netlify's CDN may keep a copy for a minute
      // and serve a slightly older one while it refreshes in the background. That removes the database round trips (and most
      // cold starts) from first-time visits. Browsers are unaffected: they still get the page's own no-store header, and a
      // page published in the Super Admin portal is live everywhere within about a minute. (Article pages are NOT in this list: what a
      // visitor sees there depends on whether they have registered, so a shared copy must never be kept.) Only the platform's own domain is
      // cached, never an academy's custom domain.
      ...["/", "/compare", "/compare/:slug", "/roadmap", "/insights", "/privacy", "/terms"].map((source) => ({
        source,
        has: [{ type: "host" as const, value: "(www\\.)?skillacademies\\.ai" }],
        headers: [{ key: "Netlify-CDN-Cache-Control", value: "public, s-maxage=60, stale-while-revalidate=600" }],
      })),
    ];
  },
};

export default nextConfig;
