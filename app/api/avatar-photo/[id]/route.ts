import { NextRequest, NextResponse } from "next/server";
import { TutorPhotos } from "@/lib/avatarPhotos";
import { readFile } from "@/lib/storage";
import { mimeTypeForPath } from "@/lib/mime";
import { getSession } from "@/lib/auth";

// Public by design (the address is an unguessable id): a presenter's photo is shown on pages the learner can see. Only the photo
// itself is served (never a list); switched-off library photos are hidden from everyone but the Super Admin.
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const p = await TutorPhotos.byId(id);
  if (!p) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (p.academy_id === null && !p.is_active) {
    const session = await getSession().catch(() => null);
    if (session?.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const buffer = await readFile(p.file_path);
  if (!buffer) return NextResponse.json({ error: "File missing" }, { status: 404 });
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": mimeTypeForPath(p.file_path),
      "Content-Length": String(buffer.length),
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    },
  });
}
