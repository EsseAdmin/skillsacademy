import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import { Academies, Courses, Plans } from "@/lib/queries";
import { planHasPromotion } from "@/lib/planFeatures";
import { getSession } from "@/lib/auth";
import { campaignLink } from "@/lib/shareLinks";
import { currentOrigin } from "@/lib/requestOrigin";

// A QR code for one of THIS academy's public course pages (optionally a module anchor, with campaign tags). Only the academy's
// own admin can ask for one, and the address is built here from a course id: this is never a general-purpose QR maker.
export async function GET(req: NextRequest, ctx: { params: Promise<{ slug: string }> }) {
  const { slug } = await ctx.params;
  const session = await getSession();
  if (!session || session.role !== "ACADEMY_ADMIN" || session.academySlug !== slug) return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  const academy = await Academies.bySlug(slug);
  if (!academy || !planHasPromotion((await Plans.byId(academy.plan_id))?.key)) return NextResponse.json({ error: "Promotion tools are included in the Growth and Enterprise plans." }, { status: 403 });
  const p = req.nextUrl.searchParams;
  const course = await Courses.byId(p.get("course") || "");
  if (!academy || !course || course.academy_id !== academy.id) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const url = campaignLink(await currentOrigin(), slug, course.id, { source: p.get("source") ?? "", medium: p.get("medium") ?? "", campaign: p.get("campaign") ?? "" }, p.get("module") || undefined);
  const png = await QRCode.toBuffer(url, { type: "png", width: 600, margin: 2, errorCorrectionLevel: "M" });
  const headers: Record<string, string> = { "Content-Type": "image/png", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (p.get("download")) headers["Content-Disposition"] = `attachment; filename="${slug}-${course.id.slice(0, 8)}-qr.png"`;
  return new NextResponse(new Uint8Array(png), { headers });
}
