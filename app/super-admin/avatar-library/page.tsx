import { requireSuperAdminSession } from "@/lib/authz";
import PortalShell from "@/components/PortalShell";
import { SUPER_ADMIN_NAV } from "@/lib/nav";
import { saHref } from "@/lib/superAdminPath";
import { Library } from "@/lib/avatarLibrary";
import { anamBase, anamConfigured } from "@/lib/anamApi";
import { setLibraryAvatarActive, moveLibraryAvatar, addLibraryAvatar, testAnamConnection } from "@/lib/actions/avatarLibrary";
import { LIVE_MAX_SECONDS } from "@/lib/avatarRules";

const input = "rounded-md border border-gray-300 px-3 py-2 text-sm font-normal bg-white";

export default async function AvatarLibraryPage({ searchParams }: { searchParams: Promise<{ saved?: string; added?: string; error?: string; connected?: string }> }) {
  const session = await requireSuperAdminSession();
  const sp = await searchParams;
  const avatars = await Library.list(false);
  const configured = anamConfigured();

  return (
    <PortalShell
      brandName="SkillsAcademy.ai"
      brandTag="Platform Admin"
      themeStyle={{ ["--brand-primary" as never]: "#0B1F3B", ["--brand-secondary" as never]: "#12294d", ["--brand-accent" as never]: "#FBCB07" }}
      navItems={SUPER_ADMIN_NAV()}
      activeHref={saHref("/super-admin/avatar-library")}
      userName={session.name}
      userRoleLabel="Super Admin"
      logoutRedirect={saHref("/super-admin/login")}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Avatar library</h1>
      <p className="text-gray-500 text-sm mb-6 max-w-3xl">
        The real-human presenters academies can choose from. An academy admin picks one, names them and assigns them to a course or module: they present the lessons as a video and answer learners&apos; questions live, from that course&apos;s material only. The avatars, voices and video rendering are provided by Anam.
      </p>
      {sp.saved && <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-sm">Saved.</div>}
      {sp.added && <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-sm" data-testid="avatar-added">Avatar added.</div>}
      {sp.connected && <div className="mb-4 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-sm" data-testid="anam-connected">Connected to Anam: the key works.</div>}
      {sp.error && <div role="alert" className="mb-4 rounded-lg bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-sm" data-testid="library-error">{sp.error}</div>}

      <section className="app-card p-6 mb-6 max-w-3xl" data-testid="anam-status" data-configured={configured ? "yes" : "no"}>
        <h2 className="font-semibold text-gray-900 mb-2">Anam connection</h2>
        <p className="text-sm mb-2">
          <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${configured ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{configured ? "Key set" : "Not connected"}</span>
          <span className="ml-2 text-gray-600">{configured ? `Talking to ${anamBase()}` : "Videos and live questions are switched off until a key is set."}</span>
        </p>
        {!configured && (
          <ol className="list-decimal pl-5 text-sm text-gray-700 grid gap-1 mb-3">
            <li>In Anam Lab (lab.anam.ai) open <strong>Settings → API keys</strong> and create a key. Use a paid plan: the free plan is limited to 30 minutes a month and non-commercial use.</li>
            <li>In Netlify open <strong>Site configuration → Environment variables</strong> and add <code>ANAM_API_KEY</code> with that key.</li>
            <li>Redeploy the site, then come back here and press Test connection.</li>
          </ol>
        )}
        <form action={testAnamConnection}><button className="rounded-md px-4 py-2 text-sm font-semibold border border-gray-300 hover:bg-gray-50" data-testid="anam-test">Test connection</button></form>
        <p className="text-xs text-gray-500 mt-3">A live conversation is limited to {Math.round(LIVE_MAX_SECONDS / 60)} minutes and counts towards the academy&apos;s avatar minutes. The key stays on the server: learners&apos; browsers only ever get a one-use token.</p>
      </section>

      <section className="mb-6">
        <h2 className="font-semibold text-gray-900 mb-3">Avatars ({avatars.filter((a) => a.active).length} on, {avatars.length} total)</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3" data-testid="library-grid">
          {avatars.map((a) => (
            <div key={a.id} className={`app-card overflow-hidden ${a.active ? "" : "opacity-60"}`} data-testid="library-card">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={Library.imageSrc(a)} alt={a.name} className="w-full aspect-[3/4] object-cover bg-gray-100" loading="lazy" />
              <div className="p-2">
                <div className="text-sm font-semibold text-gray-900">{a.name} <span className="text-xs font-normal text-gray-500">{a.gender}</span></div>
                <div className="text-[11px] text-gray-600 min-h-[2.5rem]">{a.description}</div>
                <div className="flex items-center justify-between mt-1">
                  <form action={setLibraryAvatarActive.bind(null, a.id, !a.active)}><button className="text-xs underline text-blue-700" data-testid="library-toggle">{a.active ? "Switch off" : "Switch on"}</button></form>
                  <span className="flex gap-1">
                    <form action={moveLibraryAvatar.bind(null, a.id, -1)}><button className="text-xs px-1" aria-label={`Move ${a.name} earlier`}>◀</button></form>
                    <form action={moveLibraryAvatar.bind(null, a.id, 1)}><button className="text-xs px-1" aria-label={`Move ${a.name} later`}>▶</button></form>
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="app-card p-6 mb-6 max-w-3xl">
        <h2 className="font-semibold text-gray-900 mb-1">Add an avatar</h2>
        <p className="text-sm text-gray-600 mb-3">Paste the id of an avatar from Anam Lab: one of Anam&apos;s others, or a custom avatar of a real person (only with their written consent). Its name and portrait are read from Anam.</p>
        <form action={addLibraryAvatar} className="grid gap-3 sm:grid-cols-[1fr_auto_auto] items-end" data-testid="add-avatar-form">
          <label className="text-xs font-semibold text-gray-600 grid gap-1.5">Anam avatar id
            <input name="avatar_id" required className={input} placeholder="8f2c1a3e-0000-0000-0000-000000000000" data-testid="add-avatar-id" />
          </label>
          <label className="text-xs font-semibold text-gray-600 grid gap-1.5">Voice style
            <select name="gender" className={input}><option value="female">Female</option><option value="male">Male</option></select>
          </label>
          <button className="rounded-md px-4 py-2 text-sm font-semibold app-btn-accent" data-testid="add-avatar">Add</button>
        </form>
      </section>
    </PortalShell>
  );
}
