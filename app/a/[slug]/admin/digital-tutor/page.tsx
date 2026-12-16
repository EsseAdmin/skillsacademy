import { DigitalTutorList } from "@/components/DigitalTutorPages";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <DigitalTutorList slug={slug} role="ACADEMY_ADMIN" />;
}
