import type { Metadata } from "next";
import "./globals.css";

// Every page is rendered per request so it can carry that request's script nonce (see lib/csp.ts).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "SkillAcademies.ai — Build Your Own Learning Academy",
  description:
    "SkillAcademies.ai lets businesses, charities and public sector organisations launch their own branded, multi-tenant training academy in minutes.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
