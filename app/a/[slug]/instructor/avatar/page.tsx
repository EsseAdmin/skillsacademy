import { redirect } from "next/navigation";

// The Avatar studio became the Digital Tutor section. Old bookmarks land there.
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  redirect(`/a/${slug}/instructor/digital-tutor`);
}
