import { DigitalTutorCourse } from "@/components/DigitalTutorPages";

export default async function Page({ params, searchParams }: { params: Promise<{ slug: string; id: string }>; searchParams: Promise<{ pv_saved?: string; pv_error?: string; pv_queued?: string; pv_at?: string }> }) {
  const { slug, id } = await params;
  const sp = await searchParams;
  return <DigitalTutorCourse slug={slug} role="ACADEMY_ADMIN" courseId={id} notice={{ saved: sp.pv_saved, error: sp.pv_error, queued: sp.pv_queued, at: sp.pv_at }} />;
}
