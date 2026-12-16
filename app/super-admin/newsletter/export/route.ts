import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { Subscribers, subscribersCsv } from "@/lib/newsletter";

export const dynamic = "force-dynamic";

// CSV of the newsletter list. Super Admin only.
export async function GET() {
  const session = await getSession();
  if (!session || session.role !== "SUPER_ADMIN") return NextResponse.json({ error: "Not allowed." }, { status: 403 });
  return new NextResponse(subscribersCsv(await Subscribers.list()), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="newsletter-subscribers.csv"', "Cache-Control": "no-store" },
  });
}
