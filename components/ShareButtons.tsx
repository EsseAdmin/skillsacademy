"use client";

import { useState } from "react";
import { SHARE_NETWORKS, campaignLink, shareHref, type ShareNetwork } from "@/lib/shareLinks";

const LABEL: Record<ShareNetwork, string> = { facebook: "Facebook", linkedin: "LinkedIn", x: "X", whatsapp: "WhatsApp", email: "Email" };

// "Share this course" on a public course page: plain links to each network's share screen (no third-party scripts, so nothing
// is loaded from those sites until someone clicks) and a copy-link button. Each link carries its own campaign tags.
export default function ShareButtons({ origin, slug, courseId, title, labels }: { origin: string; slug: string; courseId: string; title: string; labels: { title: string; copy: string; copied: string } }) {
  const [copied, setCopied] = useState(false);
  const plain = campaignLink(origin, slug, courseId, { source: "share", medium: "copy", campaign: "course-share" });
  async function copy() {
    try {
      await navigator.clipboard.writeText(plain);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: nothing else to do */
    }
  }
  return (
    <div className="mt-8 border-t border-gray-200 pt-5" data-testid="share-buttons">
      <h3 className="text-sm font-bold text-gray-900 mb-3">{labels.title}</h3>
      <div className="flex flex-wrap gap-2">
        {SHARE_NETWORKS.map((n) => (
          <a
            key={n}
            href={shareHref(n, campaignLink(origin, slug, courseId, { source: n, medium: n === "email" ? "email" : "social", campaign: "course-share" }), title)}
            target={n === "email" ? undefined : "_blank"}
            rel="noopener noreferrer"
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50"
            data-testid={`share-${n}`}
          >
            {LABEL[n]}
          </a>
        ))}
        <button type="button" onClick={copy} className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-800 hover:bg-gray-50" data-testid="share-copy">
          {copied ? labels.copied : labels.copy}
        </button>
      </div>
    </div>
  );
}
