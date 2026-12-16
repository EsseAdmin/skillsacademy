"use client";
/* eslint-disable @next/next/no-img-element -- previews of a picture the admin just chose (a local blob address), which next/image can't optimise */

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { analyseBrandImage, applyBrandProposal, undoBrandApply, type BrandApplyState } from "@/lib/actions/brandingAgent";
import { contrastTextColor } from "@/lib/color";

const FONTS = ["Inter", "Poppins", "Montserrat", "Playfair Display", "Georgia", "Arial"];
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/svg+xml,.png,.jpg,.jpeg,.gif,.webp,.svg";
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
const LOGO_LIMIT = 2 * 1024 * 1024;
type Role = "primary_color" | "secondary_color" | "accent_color";
interface Swatch { hex: string; share: number; neutral: boolean }
interface Look { name: string; primary_color: string; secondary_color: string; accent_color: string; font_heading: string }

// The browser opens whatever the admin dropped in (it can read PNG, JPG, GIF, WebP and SVG) and makes a small PNG of it. Only that
// PNG is sent for reading, so the server never has to decode anything but one safe format. A busy photograph can make a large PNG,
// so it is drawn smaller until the PNG is a reasonable size.
const PREVIEW_SIDES = [640, 400, 256];
const PREVIEW_BYTES = 1_500_000;
async function makePreviewPng(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    const iw = img.naturalWidth || 512;
    const ih = img.naturalHeight || 512;
    const longest = Math.max(iw, ih);
    let last: Blob | null = null;
    for (const side of PREVIEW_SIDES) {
      // Small pictures (and SVGs, which have no real size) are drawn up to 300px so their edges stay clean.
      const target = Math.min(side, Math.max(longest, 300));
      const scale = target / longest;
      const w = Math.max(1, Math.round(iw * scale));
      const h = Math.max(1, Math.round(ih * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas");
      ctx.drawImage(img, 0, 0, w, h);
      last = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("png"))), "image/png"));
      if (last.size <= PREVIEW_BYTES) break;
    }
    return last!;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function BrandingAgent({ slug, academyName, logoText, hasLogo, aiReady }: { slug: string; academyName: string; logoText: string; hasLogo: boolean; aiReady: boolean }) {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [pictureUrl, setPictureUrl] = useState<string | null>(null);
  const [stage, setStage] = useState<"idle" | "reading" | "ready" | "applied">("idle");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [usedAi, setUsedAi] = useState(false);
  const [summary, setSummary] = useState("");
  const [swatches, setSwatches] = useState<Swatch[]>([]);
  const [look, setLook] = useState<Look | null>(null);
  const [useLogo, setUseLogo] = useState(!hasLogo);
  const [role, setRole] = useState<Role>("primary_color");
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<BrandApplyState>(undefined);

  useEffect(() => () => { if (pictureUrl) URL.revokeObjectURL(pictureUrl); }, [pictureUrl]);

  async function choose(f: File | null | undefined) {
    if (!f) return;
    setError(null);
    setNote(null);
    setResult(undefined);
    if (!/^image\/(png|jpeg|gif|webp|svg\+xml)$/.test(f.type) && !/\.(png|jpe?g|gif|webp|svg)$/i.test(f.name)) {
      setError("Please choose a PNG, JPG, GIF, WebP or SVG picture.");
      return;
    }
    if (f.size > MAX_PICTURE_BYTES) {
      setError("That picture is larger than 10MB. Please use a smaller one.");
      return;
    }
    setFile(f);
    setPictureUrl(URL.createObjectURL(f));
    setUseLogo(!hasLogo && f.size <= LOGO_LIMIT);
    setStage("reading");
    try {
      const png = await makePreviewPng(f);
      const fd = new FormData();
      fd.set("preview", new File([png], "preview.png", { type: "image/png" }));
      const res = await analyseBrandImage(slug, fd);
      if (!res || res.error || !res.proposal) {
        setError(res?.error || "Something went wrong reading that picture.");
        setStage("idle");
        return;
      }
      const p = res.proposal;
      setLook({ name: p.name, primary_color: p.primary_color, secondary_color: p.secondary_color, accent_color: p.accent_color, font_heading: p.font_heading });
      setSummary(p.summary);
      setSwatches(res.palette ?? []);
      setUsedAi(!!res.usedAi);
      setNote(res.note ?? null);
      setStage("ready");
    } catch {
      setError("That picture couldn't be opened. Try a PNG, JPG, GIF, WebP or SVG.");
      setStage("idle");
    }
  }

  function reset() {
    setFile(null);
    setPictureUrl(null);
    setLook(null);
    setStage("idle");
    setError(null);
    setNote(null);
    setResult(undefined);
    if (inputRef.current) inputRef.current.value = "";
  }

  function apply() {
    if (!look || !file) return;
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(look)) fd.set(k, v);
      if (useLogo) {
        fd.set("use_as_logo", "1");
        fd.set("logo", file);
      }
      const res = await applyBrandProposal(slug, fd);
      if (res?.error) { setError(res.error); return; }
      setResult(res);
      setStage("applied");
      router.refresh();
    });
  }

  function undo() {
    if (!result) return;
    startTransition(async () => {
      const fd = new FormData();
      fd.set("newTemplateId", result.newTemplateId || "");
      fd.set("previousTemplateId", result.previousTemplateId || "");
      fd.set("newLogoPath", result.newLogoPath || "");
      fd.set("previousLogoPath", result.previousLogoPath || "");
      const res = await undoBrandApply(slug, fd);
      if (res?.error) { setError(res.error); return; }
      setResult(undefined);
      setNote(null);
      setStage("ready");
      router.refresh();
    });
  }

  const set = (k: keyof Look, v: string) => setLook((l) => (l ? { ...l, [k]: v } : l));
  const p = look?.primary_color ?? "#0B1F3B";
  const logoSrc = useLogo && pictureUrl ? pictureUrl : hasLogo ? `/api/academy-logo/${slug}` : null;

  return (
    <section className="app-card p-6 mb-8" data-testid="brand-agent">
      <div className="flex items-start justify-between gap-4 mb-1">
        <h2 className="font-semibold text-gray-900">Brand your academy from a picture</h2>
        <span className="text-[10px] font-semibold uppercase tracking-wide bg-gray-100 text-gray-600 rounded-full px-2 py-0.5">AI agent</span>
      </div>
      <p className="text-xs text-gray-500 mb-4">
        Drop in your logo or any brand image. The agent reads its colours, proposes a look for your portals and public page, and shows you a preview.
        Nothing changes until you press Apply, and you can undo it.{!aiReady && " (AI isn't set up on this platform yet, so colours will be picked from the picture automatically.)"}
      </p>

      {stage === "idle" && (
        <div
          data-testid="brand-dropzone"
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void choose(e.dataTransfer.files?.[0]); }}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); inputRef.current?.click(); } }}
          className={`rounded-lg border-2 border-dashed px-6 py-10 text-center cursor-pointer transition ${dragging ? "border-gray-900 bg-gray-50" : "border-gray-300 hover:border-gray-500"}`}
        >
          <div className="text-sm font-semibold text-gray-800">Drop a logo or brand image here, or click to choose</div>
          <div className="text-xs text-gray-500 mt-1">PNG, JPG, GIF, WebP or SVG</div>
        </div>
      )}
      <input ref={inputRef} type="file" accept={ACCEPT} className="sr-only" data-testid="brand-file" aria-label="Brand picture" onChange={(e) => void choose(e.target.files?.[0])} />

      {error && <p role="alert" data-testid="brand-error" className="mt-3 text-sm text-red-600">{error}</p>}

      {stage === "reading" && (
        <div data-testid="brand-reading" className="flex items-center gap-3 text-sm text-gray-600 py-6">
          {pictureUrl && <img src={pictureUrl} alt="" className="h-14 w-14 object-contain rounded border border-gray-200 bg-white" />}
          Reading your picture and choosing colours…
        </div>
      )}

      {look && (stage === "ready" || stage === "applied") && (
        <div data-testid="brand-proposal" className="grid md:grid-cols-2 gap-6 mt-2">
          <div className="grid gap-4 content-start">
            {summary && <p data-testid="brand-summary" className="text-sm text-gray-700">{summary}</p>}
            {note && <p data-testid="brand-note" className="text-xs text-amber-700 bg-amber-50 rounded px-3 py-2">{note}</p>}
            {usedAi && <p className="text-[11px] text-gray-400">Chosen by AI from the colours measured in your picture. You can change anything below.</p>}

            <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
              Name of this look
              <input data-testid="brand-name" value={look.name} maxLength={60} onChange={(e) => set("name", e.target.value)} disabled={stage === "applied"} className="rounded-md border border-gray-300 px-3 py-2 text-sm" />
            </label>

            <div className="grid grid-cols-3 gap-3">
              {([["primary_color", "Primary"], ["secondary_color", "Secondary"], ["accent_color", "Accent"]] as [Role, string][]).map(([k, label]) => (
                <label key={k} className="text-xs font-semibold text-gray-600 grid gap-1.5">
                  {label}
                  <input data-testid={`brand-${k}`} type="color" value={look[k]} onChange={(e) => set(k, e.target.value.toUpperCase())} disabled={stage === "applied"} className="h-10 w-full rounded-md border border-gray-300 p-1" />
                </label>
              ))}
            </div>

            {swatches.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-gray-600 mb-1.5">Colours found in your picture</div>
                <div className="flex flex-wrap items-center gap-2 mb-2" role="radiogroup" aria-label="Use a swatch as">
                  {([["primary_color", "Primary"], ["secondary_color", "Secondary"], ["accent_color", "Accent"]] as [Role, string][]).map(([k, label]) => (
                    <label key={k} className="text-[11px] text-gray-600 flex items-center gap-1">
                      <input type="radio" name="brand-role" checked={role === k} onChange={() => setRole(k)} /> {label}
                    </label>
                  ))}
                  <span className="text-[11px] text-gray-400">← click a colour to use it as this</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {swatches.map((s) => (
                    <button key={s.hex} type="button" data-testid="brand-swatch" title={`${s.hex} · ${Math.round(s.share * 100)}%`} disabled={stage === "applied"} onClick={() => set(role, s.hex)} className="h-8 w-8 rounded-full border border-gray-300" style={{ background: s.hex }} aria-label={`Use ${s.hex}`} />
                  ))}
                </div>
              </div>
            )}

            <label className="text-xs font-semibold text-gray-600 grid gap-1.5">
              Heading font
              <select data-testid="brand-font" value={look.font_heading} onChange={(e) => set("font_heading", e.target.value)} disabled={stage === "applied"} className="rounded-md border border-gray-300 px-3 py-2 text-sm">
                {FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </label>

            {file && file.size <= LOGO_LIMIT ? (
              <label className="text-sm text-gray-700 flex items-start gap-2">
                <input data-testid="brand-use-logo" type="checkbox" checked={useLogo} onChange={(e) => setUseLogo(e.target.checked)} disabled={stage === "applied"} className="mt-1" />
                <span>Also use this picture as my academy&apos;s logo{hasLogo && <span className="block text-xs text-gray-500">You already have a logo; this would replace it (Undo puts it back).</span>}</span>
              </label>
            ) : (
              <p className="text-xs text-gray-500">This picture is over 2MB, so it can&apos;t be used as the logo. The colours can still be applied.</p>
            )}

            {stage === "ready" && (
              <div className="flex flex-wrap gap-3">
                <button type="button" data-testid="brand-apply" onClick={apply} disabled={busy} className="app-btn-primary rounded-md px-5 py-2.5 text-sm font-semibold disabled:opacity-60">
                  {busy ? "Applying…" : "Apply this look"}
                </button>
                <button type="button" onClick={reset} disabled={busy} className="rounded-md border border-gray-300 px-4 py-2.5 text-sm text-gray-700">Choose another picture</button>
              </div>
            )}
            {stage === "applied" && result?.success && (
              <div data-testid="brand-applied" className="rounded-md bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-800">
                <strong>{result.templateName}</strong> is now your academy&apos;s look{result.logoChanged ? ", and your picture is the logo" : ""}.
                {result.previousTemplateName && <> It replaced <em>{result.previousTemplateName}</em>.</>}
                <div className="mt-2 flex gap-3">
                  <button type="button" data-testid="brand-undo" onClick={undo} disabled={busy} className="rounded-md border border-green-300 bg-white px-3 py-1.5 text-xs font-semibold text-green-900">{busy ? "Undoing…" : "Undo"}</button>
                  <button type="button" onClick={reset} disabled={busy} className="text-xs text-green-900 underline">Done</button>
                </div>
              </div>
            )}
          </div>

          <div>
            <div className="text-xs font-semibold text-gray-600 mb-1.5">Preview</div>
            <div data-testid="brand-preview" className="rounded-lg overflow-hidden border border-gray-200 flex text-xs" style={{ height: 250 }}>
              <div className="w-2/5 p-3 flex flex-col gap-2" style={{ background: p, color: contrastTextColor(p) }}>
                <div className="flex items-center gap-2 min-h-8">
                  {logoSrc ? <img src={logoSrc} alt="" className="h-8 max-w-[70%] object-contain" /> : <span className="font-bold" style={{ fontFamily: look.font_heading }}>{logoText || academyName}</span>}
                </div>
                {["Dashboard", "Courses", "People"].map((n, i) => (
                  <div key={n} className="rounded px-2 py-1" style={{ background: i === 0 ? "rgba(255,255,255,0.18)" : "transparent" }}>{n}</div>
                ))}
              </div>
              <div className="flex-1 p-4 bg-white flex flex-col gap-3">
                <div className="text-base font-bold text-gray-900" style={{ fontFamily: look.font_heading }}>Welcome to {academyName}</div>
                <div className="h-1.5 w-16 rounded" style={{ background: look.accent_color }} />
                <div className="rounded-md p-3" style={{ background: look.secondary_color, color: contrastTextColor(look.secondary_color) }}>A card or banner in your secondary colour</div>
                <div>
                  <span className="inline-block rounded-md px-3 py-1.5 font-semibold" style={{ background: p, color: contrastTextColor(p) }}>Enrol now</span>
                  <span className="inline-block rounded-full px-3 py-1 ml-2 font-semibold" style={{ background: look.accent_color, color: contrastTextColor(look.accent_color) }}>New</span>
                </div>
              </div>
            </div>
            <p className="text-[11px] text-gray-400 mt-2">A sketch of how your navigation, buttons and highlights will look. It also colours your public academy page.</p>
          </div>
        </div>
      )}
    </section>
  );
}
