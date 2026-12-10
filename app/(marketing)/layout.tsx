import "./marketing.css";
import { MarketingNav, MarketingFooter, themeStyle } from "@/components/MarketingSections";
import { loadPublishedHome, loadHomeData } from "@/lib/marketingContent";
import SalesChat from "@/components/SalesChat";
import { SALES_SUGGESTIONS } from "@/lib/aiSales";
import { imageUrl } from "@/lib/marketingPage";

// The navigation and footer come from the home page the super admin publishes
// (Super Admin → Home page), so they stay the same on the sign-up and log-in pages.
export const dynamic = "force-dynamic";

export default async function MarketingLayout({ children }: { children: React.ReactNode }) {
  const page = await loadPublishedHome();
  const { ctx } = await loadHomeData();
  return (
    <div className="marketing" style={themeStyle(page)}>
      <MarketingNav page={page} />
      {children}
      <MarketingFooter page={page} ctx={ctx} />
      <SalesChat suggestions={SALES_SUGGESTIONS} brand={{ before: page.nav.logoBefore, accent: page.nav.logoAccent, after: page.nav.logoAfter }} photo={page.nav.assistantPhoto ? imageUrl(page.nav.assistantPhoto) : null} photoAlt={page.nav.assistantPhotoAlt ?? ""} />
    </div>
  );
}
