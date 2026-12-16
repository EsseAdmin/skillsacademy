import { notFound } from "next/navigation";
import { Academies, Templates, Users } from "@/lib/queries";
import { requireTenantSession } from "@/lib/authz";
import { themeVars } from "@/lib/theme";
import PortalShell from "@/components/PortalShell";
import TrialBanner from "@/components/TrialBanner";
import AccountSettingsForm from "@/components/AccountSettingsForm";
import { ADMIN_NAV } from "@/lib/nav";

export default async function AccountSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const session = await requireTenantSession(slug, ["ACADEMY_ADMIN"]);
  const academy = await Academies.bySlug(slug);
  const user = await Users.byId(session.userId);
  if (!academy || !user) notFound();
  const template = (await Templates.byId(academy.template_id))!;

  return (
    <PortalShell
      brandName={academy.logo_text}
      brandTag="Academy Admin"
      themeStyle={themeVars(template)}
      navItems={ADMIN_NAV(slug)}
      activeHref={`/a/${slug}/admin/account`}
      userName={user.name}
      userRoleLabel="Academy Admin"
      logoutRedirect={`/a/${slug}/login`}
      trialBanner={<TrialBanner academy={academy} slug={slug} showManage />}
    >
      <h1 className="text-2xl font-bold text-gray-900 mb-1">Account Settings</h1>
      <p className="text-gray-500 text-sm mb-8">Your company, your own details and the contact details we hold for this academy.</p>
      <AccountSettingsForm
        slug={slug}
        initial={{
          companyName: academy.company_name ?? "",
          adminName: user.name,
          academyName: academy.name,
          email: user.email,
          phone: academy.contact_phone ?? "",
          line1: academy.address_line1 ?? "",
          line2: academy.address_line2 ?? "",
          town: academy.address_town ?? "",
          postcode: academy.address_postcode ?? "",
          country: academy.address_country ?? "",
        }}
      />
    </PortalShell>
  );
}
