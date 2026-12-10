// Brand colours from a picture. Pure functions (no database, no network): the Branding agent measures the real colours in the
// admin's logo or brand image here, and the AI only chooses which of those measured colours play which role. Anything the AI
// returns is checked against the measured palette (sanitizeBrandProposal) and, when it is unusable or the AI isn't available,
// fallbackBrand() makes the same decision without it.
import { contrastTextColor } from "@/lib/color";

export const BRAND_FONTS = ["Inter", "Poppins", "Montserrat", "Playfair Display", "Georgia", "Arial"] as const;
export type BrandFont = (typeof BRAND_FONTS)[number];

export interface PaletteColor {
  hex: string; // "#RRGGBB", upper case
  share: number; // 0..1 of the visible (non-transparent) pixels
  neutral: boolean; // white, black or grey: kept, but never chosen as a brand colour unless nothing else exists
}

export interface BrandProposal {
  name: string;
  primary_color: string;
  secondary_color: string;
  accent_color: string;
  font_heading: BrandFont;
  summary: string;
}

type RGB = [number, number, number];

export function hexToRgb(hex: string): RGB | null {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex).trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
}

export function rgbToHex([r, g, b]: RGB): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

/** Accepts "#abc", "abc", "#aabbcc" and returns "#AABBCC", or null. */
export function normaliseHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(v)) return `#${v[0]}${v[0]}${v[1]}${v[1]}${v[2]}${v[2]}`.toUpperCase();
  if (/^[0-9a-f]{6}$/i.test(v)) return `#${v}`.toUpperCase();
  return null;
}

function toHsl([r, g, b]: RGB): { s: number; l: number } {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { s: 0, l };
  const d = max - min;
  return { s: l > 0.5 ? d / (2 - max - min) : d / (max + min), l };
}

function luminance([r, g, b]: RGB): number {
  const f = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

export function distance(a: RGB, b: RGB): number {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
}

/** Mixes `hex` with another colour: t = 0 is `hex`, t = 1 is `other`. */
export function mix(hex: string, other: string, t: number): string {
  const a = hexToRgb(hex) ?? [0, 0, 0], b = hexToRgb(other) ?? [0, 0, 0];
  return rgbToHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}

const isNeutral = (rgb: RGB) => { const { s, l } = toHsl(rgb); return s < 0.14 || l > 0.94 || l < 0.06; };

/**
 * The main colours of an RGBA picture, most common first. Colours are grouped into small bins, near-identical bins are merged,
 * transparent pixels are ignored, and shades that cover under 1% of the picture (anti-aliasing blends, noise) are dropped.
 * Chromatic colours come first; at most two neutrals (the commonest dark and light) follow.
 */
export function extractPalette(rgba: Uint8Array | Buffer, maxColors = 8): PaletteColor[] {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  const pixels = Math.floor(rgba.length / 4);
  const step = Math.max(1, Math.floor(pixels / 250_000));
  let total = 0;
  for (let p = 0; p < pixels; p += step) {
    const i = p * 4;
    if (rgba[i + 3] < 128) continue;
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const bin = bins.get(key);
    if (bin) { bin.n++; bin.r += r; bin.g += g; bin.b += b; } else bins.set(key, { n: 1, r, g, b });
    total++;
  }
  if (!total) return [];

  // Greedy merge, biggest bins first, into clusters whose colour is the weighted mean.
  const clusters: { n: number; r: number; g: number; b: number }[] = [];
  for (const bin of [...bins.values()].sort((a, b) => b.n - a.n)) {
    const mean: RGB = [bin.r / bin.n, bin.g / bin.n, bin.b / bin.n];
    const hit = clusters.find((c) => distance([c.r / c.n, c.g / c.n, c.b / c.n], mean) < 44);
    if (hit) { hit.n += bin.n; hit.r += bin.r; hit.g += bin.g; hit.b += bin.b; } else clusters.push({ ...bin });
  }

  const all: PaletteColor[] = clusters
    .map((c) => {
      const rgb: RGB = [c.r / c.n, c.g / c.n, c.b / c.n];
      return { hex: rgbToHex(rgb), share: c.n / total, neutral: isNeutral(rgb) };
    })
    .filter((c) => c.share >= 0.01)
    .sort((a, b) => b.share - a.share);

  const chromatic = all.filter((c) => !c.neutral);
  const neutrals: PaletteColor[] = [];
  const dark = all.find((c) => c.neutral && toHsl(hexToRgb(c.hex)!).l < 0.5);
  const light = all.find((c) => c.neutral && toHsl(hexToRgb(c.hex)!).l >= 0.5);
  if (dark) neutrals.push(dark);
  if (light) neutrals.push(light);
  return [...chromatic, ...neutrals].slice(0, maxColors);
}

/** True when the picture's visible pixels are mostly light (a logo that needs a dark backdrop to be seen). */
export function isMostlyLight(rgba: Uint8Array | Buffer): boolean {
  let sum = 0, n = 0;
  const pixels = Math.floor(rgba.length / 4);
  const step = Math.max(1, Math.floor(pixels / 100_000));
  for (let p = 0; p < pixels; p += step) {
    const i = p * 4;
    if (rgba[i + 3] < 128) continue;
    sum += luminance([rgba[i], rgba[i + 1], rgba[i + 2]]);
    n++;
  }
  return n > 0 && sum / n > 0.6;
}

// Dark enough that white text on it passes WCAG AA (contrast 4.5:1 means a relative luminance of about 0.18 or less).
const usable = (hex: string) => luminance(hexToRgb(hex)!) <= 0.18;

/** Makes a colour dark enough to carry white text and to read as a navigation / button colour. */
function deepen(hex: string): string {
  let out = hex;
  for (let i = 0; i < 12 && !usable(out); i++) out = mix(out, "#000000", 0.15);
  return out;
}

function pickDistinct(candidates: string[], taken: string[], minDist = 60): string | null {
  for (const c of candidates) {
    const rgb = hexToRgb(c)!;
    if (taken.every((t) => distance(rgb, hexToRgb(t)!) >= minDist)) return c;
  }
  return null;
}

/** The same decision the AI is asked to make, made by rules: used when the AI isn't available or answers badly. */
export function fallbackBrand(palette: PaletteColor[], academyName: string): BrandProposal {
  const chromatic = palette.filter((c) => !c.neutral);
  const neutrals = palette.filter((c) => c.neutral);
  const name = `${academyName.trim().slice(0, 45) || "Academy"} brand`;

  let primary: string;
  if (chromatic.length) {
    // The colour that is both common and vivid, preferring one that already carries white text.
    const ranked = [...chromatic].sort((a, b) => {
      const score = (c: PaletteColor) => c.share * (0.4 + toHsl(hexToRgb(c.hex)!).s) * (usable(c.hex) ? 1.6 : 1);
      return score(b) - score(a);
    });
    primary = deepen(ranked[0].hex);
  } else {
    const dark = neutrals.find((c) => toHsl(hexToRgb(c.hex)!).l < 0.5);
    primary = dark ? dark.hex : "#1F2937";
    if (!usable(primary)) primary = "#1F2937";
  }

  // Accent: the brand's next most striking colour. Secondary: a deeper supporting colour (another brand colour, a dark neutral from
  // the picture such as charcoal, or simply a deeper shade of the primary).
  const others = [...chromatic].sort((a, b) => b.share * (0.4 + toHsl(hexToRgb(b.hex)!).s) - a.share * (0.4 + toHsl(hexToRgb(a.hex)!).s)).map((c) => c.hex);
  const accent =
    pickDistinct(others, [primary], 50) ??
    pickDistinct(others.map((h) => mix(h, "#FFFFFF", 0.35)), [primary], 40) ??
    mix(primary, "#FFFFFF", 0.5);
  const darkNeutrals = neutrals.filter((c) => luminance(hexToRgb(c.hex)!) < 0.12 && luminance(hexToRgb(c.hex)!) > 0.005).map((c) => c.hex);
  const secondary =
    pickDistinct(others.map(deepen), [primary, accent], 45) ??
    pickDistinct(darkNeutrals, [primary, accent], 45) ??
    pickDistinct([mix(primary, "#000000", 0.35), mix(primary, "#000000", 0.55), mix(primary, "#FFFFFF", 0.25)], [primary, accent], 30) ??
    mix(primary, "#000000", 0.6);

  return {
    name,
    primary_color: primary,
    secondary_color: secondary,
    accent_color: accent,
    font_heading: "Inter",
    summary: chromatic.length
      ? "Colours were taken from the most common shades in your picture."
      : "Your picture is black, white or grey, so the colours are based on its darkest shade.",
  };
}

/** Snaps a colour to a measured one when it is close (the AI reads hex values by eye; the pixels are exact). */
export function snapToPalette(hex: string, palette: PaletteColor[], within = 42): string {
  const rgb = hexToRgb(hex)!;
  let best: { hex: string; d: number } | null = null;
  for (const c of palette) {
    const d = distance(rgb, hexToRgb(c.hex)!);
    if (d <= within && (!best || d < best.d)) best = { hex: c.hex, d };
  }
  return best ? best.hex : hex;
}

const clean = (v: unknown, max: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

/**
 * Turns whatever the AI returned into a proposal the app can safely apply: each colour must be a real hex code (snapped to a
 * measured one when close), the three roles must look different from each other, the primary colour must be dark enough for
 * white text, and the font must be one the app offers. Anything unusable falls back to the rule-based choice for that slot.
 */
export function sanitizeBrandProposal(raw: unknown, palette: PaletteColor[], academyName: string): BrandProposal {
  const base = fallbackBrand(palette, academyName);
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = (value: unknown, fallback: string) => {
    const hex = normaliseHex(value);
    return hex ? snapToPalette(hex, palette) : fallback;
  };
  let primary = pick(r.primary_color, base.primary_color);
  let secondary = pick(r.secondary_color, base.secondary_color);
  let accent = pick(r.accent_color, base.accent_color);
  if (!usable(primary)) primary = deepen(primary);
  const same = (a: string, b: string, d: number) => distance(hexToRgb(a)!, hexToRgb(b)!) < d;
  if (same(secondary, primary, 40)) secondary = base.secondary_color;
  if (same(secondary, primary, 40)) secondary = mix(primary, "#000000", 0.35);
  if (same(accent, primary, 40) || same(accent, secondary, 40)) accent = base.accent_color;
  if (same(accent, primary, 40) || same(accent, secondary, 40)) accent = mix(primary, "#FFFFFF", 0.5);
  const font = (BRAND_FONTS as readonly string[]).includes(String(r.font_heading)) ? (r.font_heading as BrandFont) : base.font_heading;
  return {
    name: clean(r.name, 60) || base.name,
    primary_color: primary,
    secondary_color: secondary,
    accent_color: accent,
    font_heading: font,
    summary: clean(r.summary, 400) || base.summary,
  };
}

/** Text colour that is readable on the colour (for the preview). */
export const readableOn = contrastTextColor;
