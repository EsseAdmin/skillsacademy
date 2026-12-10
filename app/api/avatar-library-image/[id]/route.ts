import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { Library } from "@/lib/avatarLibrary";
import { allowedPortraitUrl } from "@/lib/avatarRules";

export const dynamic = "force-dynamic";

// A library avatar's portrait, fetched from the provider's own image host and cached for a day, so pages need no outside image host
// and the provider is not called for every page view. Only signed-in people can load it; only https URLs on the provider's hosts are fetched.
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const notFound = () => new NextResponse(null, { status: 404 });
  if (!(await getSession().catch(() => null))) return notFound();
  const a = await Library.byId(id);
  const url = a ? allowedPortraitUrl(a.image_url) : "";
  if (!a || !url) return notFound();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: "force-cache" });
    const type = (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!r.ok || !/^image\/(png|jpeg|webp)$/.test(type)) return notFound();
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length === 0 || buf.length > 3 * 1024 * 1024) return notFound();
    return new NextResponse(new Uint8Array(buf), {
      headers: { "Content-Type": type, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" },
    });
  } catch {
    return notFound();
  }
}
