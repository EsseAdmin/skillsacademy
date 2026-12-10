import { PNG } from "pngjs";
import { extractPalette, isMostlyLight, type PaletteColor } from "@/lib/brandPalette";

// The Branding agent reads a PNG preview that the admin's browser makes from whatever picture they dropped in (the browser can
// open PNG, JPG, GIF, WebP and SVG; the server only has to understand one safe format). The preview is checked here before it
// is decoded: it must really be a PNG, and small enough that decoding it cannot use much memory.
export const PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
export const PREVIEW_MAX_SIDE = 1600;
const MAX_PIXELS = 2_000_000;

export class BrandImageError extends Error {}

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface PreparedBrandImage {
  palette: PaletteColor[];
  /** The picture as a PNG for the AI to look at: a logo with a see-through background is placed on a backdrop it shows up on. */
  visionPng: Buffer;
  width: number;
  height: number;
  transparent: boolean;
}

export function prepareBrandImage(buf: Buffer): PreparedBrandImage {
  if (buf.length > PREVIEW_MAX_BYTES) throw new BrandImageError("That picture is too large.");
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) throw new BrandImageError("That picture couldn't be read. Try a PNG, JPG, GIF, WebP or SVG.");
  // The size is in the header, before any pixels are decoded.
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (!width || !height || width > PREVIEW_MAX_SIDE || height > PREVIEW_MAX_SIDE || width * height > MAX_PIXELS) {
    throw new BrandImageError("That picture is too large to read.");
  }
  let png: PNG;
  try {
    png = PNG.sync.read(buf);
  } catch {
    throw new BrandImageError("That picture couldn't be read. Try a PNG, JPG, GIF, WebP or SVG.");
  }
  const data = png.data;
  const palette = extractPalette(data);
  if (!palette.length) throw new BrandImageError("That picture is empty or fully see-through, so there are no colours to read.");

  let see = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) see++;
  const transparent = see / (data.length / 4) > 0.02;
  let out = buf;
  if (transparent) {
    const bg = isMostlyLight(data) ? [31, 41, 55] : [255, 255, 255];
    const flat = new PNG({ width: png.width, height: png.height });
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3] / 255;
      for (let k = 0; k < 3; k++) flat.data[i + k] = Math.round(data[i + k] * a + bg[k] * (1 - a));
      flat.data[i + 3] = 255;
    }
    out = PNG.sync.write(flat);
  }
  return { palette, visionPng: out, width: png.width, height: png.height, transparent };
}
