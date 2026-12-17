import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { isPlatformHost } from "@/lib/platformDomains";
import { INTERNAL_BASE, normaliseSecretPath } from "@/lib/superAdminPath";
import { buildCsp, cspMode, makeNonce } from "@/lib/csp";
import { selfFetch } from "@/lib/cloudflare";

const SESSION_COOKIE = "sa_session";
import { authSecret } from "@/lib/secret";
const secretKey = authSecret();
const key = new TextEncoder().encode(secretKey);

async function readSession(req: NextRequest) {
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    return payload as { role: string; academySlug: string | null };
  } catch {
    return null;
  }
}

// Best-effort, per-instance cache mapping a custom domain hostname to the
// academy slug it resolves to (or null if it isn't connected to any
// verified academy). See app/api/resolve-domain/route.ts for why this is
// a fetch() call rather than a direct DB query from here. The cache just
// amortizes that extra hop — a cold instance, a new region, or an expired
// entry simply takes the slow path once and is never incorrect.
const DOMAIN_CACHE_TTL_MS = 60_000;
const domainCache = new Map<string, { slug: string | null; expires: number }>();

async function resolveCustomDomain(req: NextRequest, host: string): Promise<string | null> {
  const cached = domainCache.get(host);
  if (cached && cached.expires > Date.now()) return cached.slug;

  try {
    const url = new URL("/api/resolve-domain", req.nextUrl.origin);
    url.searchParams.set("host", host);
    const res = await selfFetch(url);
    const slug = res.ok ? ((await res.json()) as { slug: string | null }).slug : null;
    domainCache.set(host, { slug, expires: Date.now() + DOMAIN_CACHE_TTL_MS });
    return slug;
  } catch {
    // Lookup failed (network hiccup, cold start, etc.) — fail safe by
    // falling back to any (possibly stale) cached value rather than
    // blocking the request or throwing out of middleware.
    return cached?.slug ?? null;
  }
}

// Paths vulnerability scanners probe for secrets (.env, .git, wp-login ...). On Netlify these were answered by
// redirect rules in netlify.toml; here they get a plain 404 before any page code or database work runs.
const BLOCKED_PROBE = new RegExp(
  "^/(?:\\.env.*|\\.git(?:/.*)?|\\.aws/.*|\\.ssh/.*|\\.svn/.*|\\.vscode/.*|\\.DS_Store|\\.htaccess|" +
    "wp-admin/.*|wp-content/.*|wp-includes/.*|wp-json/.*|wp-login\\.php|wp-config\\.php|xmlrpc\\.php|phpinfo\\.php|" +
    "phpmyadmin/.*|cgi-bin/.*|vendor/.*|administrator/.*|config\\.json|server-status|backup\\.sql|backup\\.zip)$"
);

export async function proxy(req: NextRequest) {
  if (BLOCKED_PROBE.test(req.nextUrl.pathname)) {
    return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  }

  // A fresh nonce per page request: handed to Next.js through the request headers (it stamps its scripts with it) and sent to the
  // browser in the response's Content-Security-Policy. Redirects don't render a page, so they carry no policy.
  const mode = cspMode();
  const nonce = makeNonce();
  const csp = buildCsp(nonce);
  const cspHeader = mode === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
  const requestHeaders = new Headers(req.headers);
  if (mode !== "off") {
    requestHeaders.set("x-nonce", nonce);
    requestHeaders.set(cspHeader, csp);
  }
  const withCsp = (res: NextResponse) => {
    if (mode !== "off") res.headers.set(cspHeader, csp);
    return res;
  };
  const next = (init?: { headers?: HeadersInit }) => withCsp(NextResponse.next({ request: { headers: requestHeaders }, ...init }));
  const rewrite = (url: URL, init?: { status?: number; headers?: HeadersInit }) => withCsp(NextResponse.rewrite(url, { request: { headers: requestHeaders }, ...init }));

  let pathname = req.nextUrl.pathname;
  const host = req.headers.get("host") || req.nextUrl.hostname;

  // If this request arrived on a domain that isn't the platform's own
  // (skillsacademy.ai, the Netlify default domain, localhost, etc.), see
  // if it's a verified custom domain for some academy. If so, everything
  // below runs as if the request had come in on skillsacademy.ai/a/{slug}
  // instead — same auth guards, same routing, just rewritten internally
  // so the academy's site loads at the visitor's own domain rather than
  // 404ing or showing the plain marketing site.
  //
  // Note: only the bare paths that aren't already slug-prefixed get
  // rewritten. Existing links throughout the app are hardcoded to
  // `/a/{slug}/...`, so following one of those from a custom domain will
  // still show `/a/{slug}/...` in the address bar rather than staying
  // "clean" — the root page and any bookmarked/typed clean path do get
  // rewritten correctly, which covers the common case of visitors landing
  // on the academy's own domain.
  let targetUrl: URL | null = null;
  if (!isPlatformHost(host)) {
    const slug = await resolveCustomDomain(req, host);
    if (slug) {
      const prefix = `/a/${slug}`;
      if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) {
        targetUrl = req.nextUrl.clone();
        targetUrl.pathname = pathname === "/" ? prefix : `${prefix}${pathname}`;
        pathname = targetUrl.pathname;
      }
    }
  }

  // ---- Super Admin portal --------------------------------------------------------------------------------------------
  // Pages are built under /super-admin. When SUPER_ADMIN_PATH is set the portal is served ONLY at that secret address
  // (rewritten to /super-admin/...), and /super-admin itself answers a plain "not found" to everybody.
  const secret = normaliseSecretPath(process.env.SUPER_ADMIN_PATH);
  const isInternal = pathname === INTERNAL_BASE || pathname.startsWith(`${INTERNAL_BASE}/`);
  const secretRest = secret && (pathname === secret || pathname.startsWith(`${secret}/`)) ? pathname.slice(secret.length) : null;

  if (secret && isInternal) {
    const url = req.nextUrl.clone();
    url.pathname = "/not-found-portal";
    return rewrite(url, { status: 404 });
  }

  if (secretRest !== null || (!secret && isInternal)) {
    const rest = secretRest !== null ? secretRest : pathname.slice(INTERNAL_BASE.length);
    const open = rest === "/login" || rest === "/login/" || rest === "/login/verify" || rest === "/login/verify/";
    if (!open) {
      const session = await readSession(req);
      if (!session || session.role !== "SUPER_ADMIN") {
        const url = req.nextUrl.clone();
        url.pathname = `${secret ?? INTERNAL_BASE}/login`;
        return NextResponse.redirect(url);
      }
    }
    if (secretRest !== null) {
      const url = req.nextUrl.clone();
      url.pathname = `${INTERNAL_BASE}${rest}`;
      return rewrite(url, { headers: { "x-robots-tag": "noindex, nofollow" } });
    }
    return targetUrl ? rewrite(targetUrl) : next({ headers: { "x-robots-tag": "noindex, nofollow" } });
  }

  const tenantMatch = pathname.match(/^\/a\/([^/]+)\/(admin|instructor|learner)(\/|$)/);
  if (tenantMatch) {
    const [, slug, area] = tenantMatch;
    const session = await readSession(req);
    const roleForArea: Record<string, string> = {
      admin: "ACADEMY_ADMIN",
      instructor: "INSTRUCTOR",
      learner: "LEARNER",
    };
    if (!session || session.academySlug !== slug || session.role !== roleForArea[area]) {
      const url = req.nextUrl.clone();
      url.pathname = `/a/${slug}/login`;
      return NextResponse.redirect(url);
    }
    return targetUrl ? rewrite(targetUrl) : next();
  }

  return targetUrl ? rewrite(targetUrl) : next();
}

export const config = {
  // Runs on every request except static assets and API routes (API routes
  // are excluded so app/api/resolve-domain itself, which this file calls
  // via fetch(), can never recurse back through this middleware).
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico).*)"],
};
