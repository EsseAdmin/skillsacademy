"use client";

import { useState } from "react";
import { campaignLink } from "@/lib/shareLinks";

export interface PromoteCourse {
  id: string;
  title: string;
  published: boolean;
  modules: { id: string; title: string }[];
}

const input = "rounded-md border border-gray-300 px-2.5 py-1.5 text-sm font-normal";

// Admin → Promote: a copy-able public link for each course and module, optional campaign tags, and a downloadable QR code.
export default function PromoteLinks({ slug, origin, courses, academyPublished }: { slug: string; origin: string; courses: PromoteCourse[]; academyPublished: boolean }) {
  const [tags, setTags] = useState({ source: "", medium: "", campaign: "" });
  const [copied, setCopied] = useState("");
  const set = (k: keyof typeof tags) => (e: React.ChangeEvent<HTMLInputElement>) => setTags((t) => ({ ...t, [k]: e.target.value }));

  async function copy(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      setTimeout(() => setCopied((c) => (c === id ? "" : c)), 1800);
    } catch {
      /* the link is also shown in the box, so it can be copied by hand */
    }
  }
  const qr = (courseId: string, moduleId?: string, download = false) => {
    const q = new URLSearchParams({ course: courseId, ...tags });
    if (moduleId) q.set("module", moduleId);
    if (download) q.set("download", "1");
    return `/api/a/${slug}/qr?${q.toString()}`;
  };

  return (
    <div className="grid gap-5" data-testid="promote-links">
      {!academyPublished && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" data-testid="not-published-note">
          Your academy site isn&apos;t published yet, so these links won&apos;t open for the public. Publish it under Academy Site first.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3" data-testid="campaign-tags">
        <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
          Campaign source <span className="font-normal text-gray-500">e.g. newsletter</span>
          <input value={tags.source} onChange={set("source")} maxLength={50} className={input} data-testid="tag-source" />
        </label>
        <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
          Medium <span className="font-normal text-gray-500">e.g. email, social</span>
          <input value={tags.medium} onChange={set("medium")} maxLength={50} className={input} data-testid="tag-medium" />
        </label>
        <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
          Campaign name <span className="font-normal text-gray-500">e.g. spring-launch</span>
          <input value={tags.campaign} onChange={set("campaign")} maxLength={50} className={input} data-testid="tag-campaign" />
        </label>
      </div>
      <p className="text-xs text-gray-500">The tags are added to the links below, so your web analytics can show which campaign brought each visitor. Leave them empty for a plain link.</p>

      {courses.map((c) => {
        const link = campaignLink(origin, slug, c.id, tags);
        return (
          <div key={c.id} className="app-card p-5" data-testid="promote-course">
            <div className="flex items-start justify-between gap-3 flex-wrap mb-3">
              <div className="font-semibold text-gray-900">{c.title}{!c.published && <span className="ml-2 text-xs font-medium text-amber-700">draft: not public yet</span>}</div>
            </div>
            <div className="flex flex-wrap gap-4">
              <div className="grid gap-2 flex-1 min-w-[260px]">
                <input readOnly value={link} onFocus={(e) => e.currentTarget.select()} className={`${input} w-full font-mono text-xs`} data-testid="course-link" aria-label={`Link to ${c.title}`} />
                <div className="flex gap-2 flex-wrap">
                  <button type="button" onClick={() => copy(c.id, link)} className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold" data-testid="copy-course-link">
                    {copied === c.id ? "Copied ✓" : "Copy link"}
                  </button>
                  <a href={qr(c.id, undefined, true)} className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold" data-testid="download-qr">Download QR code</a>
                  <a href={`/a/${slug}/admin/promote?course=${c.id}#email`} className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-semibold">Email it to learners</a>
                </div>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr(c.id)} alt={`QR code for ${c.title}`} width={112} height={112} className="rounded border border-gray-200" data-testid="qr-image" />
            </div>
            {c.modules.length > 0 && (
              <details className="mt-4">
                <summary className="text-sm font-semibold text-gray-700 cursor-pointer">Link to a single module ({c.modules.length})</summary>
                <ul className="grid gap-2 mt-3">
                  {c.modules.map((m) => {
                    const ml = campaignLink(origin, slug, c.id, tags, m.id);
                    return (
                      <li key={m.id} className="flex items-center gap-2 flex-wrap text-sm" data-testid="module-link-row">
                        <span className="w-48 truncate text-gray-800">{m.title}</span>
                        <input readOnly value={ml} onFocus={(e) => e.currentTarget.select()} className={`${input} flex-1 min-w-[200px] font-mono text-xs`} data-testid="module-link" aria-label={`Link to ${m.title}`} />
                        <button type="button" onClick={() => copy(m.id, ml)} className="rounded-md border border-gray-300 px-3 py-1 text-xs font-semibold">{copied === m.id ? "Copied ✓" : "Copy"}</button>
                        <a href={qr(c.id, m.id, true)} className="rounded-md border border-gray-300 px-3 py-1 text-xs font-semibold">QR</a>
                      </li>
                    );
                  })}
                </ul>
              </details>
            )}
          </div>
        );
      })}
    </div>
  );
}
