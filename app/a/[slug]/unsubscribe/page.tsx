import { notFound } from "next/navigation";
import Link from "next/link";
import { Academies, Templates, Users } from "@/lib/queries";
import { getT, normalizeLang } from "@/lib/i18n";
import { themeVars } from "@/lib/theme";
import { validUnsubscribeToken } from "@/lib/unsubscribe";
import { unsubscribeLearner } from "@/lib/actions/unsubscribe";

// The link at the bottom of every academy email. A page with a button (rather than a link that acts on its own) so that mail
// scanners that open every link can't unsubscribe people by accident.
export default async function UnsubscribePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ u?: string; t?: string; done?: string }> }) {
  const { slug } = await params;
  const { u = "", t: token = "", done } = await searchParams;
  const academy = await Academies.bySlug(slug);
  if (!academy) notFound();
  const tr = getT(normalizeLang(academy.language));
  const template = (await Templates.byId(academy.template_id))!;
  const user = u && validUnsubscribeToken(u, token) ? await Users.byId(u) : undefined;
  const valid = !!user && user.academy_id === academy.id;
  const action = unsubscribeLearner.bind(null, slug);

  return (
    <div lang={normalizeLang(academy.language)} className="min-h-screen flex items-center justify-center p-8" style={themeVars(template)}>
      <div className="w-full max-w-md app-card p-8" data-testid="unsubscribe">
        <h1 className="text-xl font-bold text-gray-900 mb-3">{tr("unsub_title")}</h1>
        {!valid ? (
          <p className="text-sm text-gray-700" data-testid="unsub-invalid">{tr("unsub_invalid")}</p>
        ) : done || user.email_unsubscribed_at ? (
          <p className="text-sm text-gray-700" data-testid="unsub-done">{tr("unsub_done", { academy: academy.name })}</p>
        ) : (
          <>
            <p className="text-sm text-gray-700 mb-5">{tr("unsub_intro", { academy: academy.name, email: user.email })}</p>
            <form action={action}>
              <input type="hidden" name="u" value={u} />
              <input type="hidden" name="t" value={token} />
              <button type="submit" className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold" data-testid="unsub-button">{tr("unsub_button")}</button>
            </form>
          </>
        )}
        <p className="mt-6 text-sm">
          <Link href={`/a/${slug}`} className="app-link">{tr("unsub_back", { academy: academy.name })}</Link>
        </p>
      </div>
    </div>
  );
}
