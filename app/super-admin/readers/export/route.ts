import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ArticleReaders, readersCsv } from "@/lib/articleReaders";

export const dynamic = "force-dynamic";

// CSV of the people who registered to read Insights articles. Super Admin only.
export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  return new NextResponse(readersCsv(await ArticleReaders.list()), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="article-readers.csv"', "Cache-Control": "no-store" },
  });
}
