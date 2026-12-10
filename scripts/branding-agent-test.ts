// Unit tests for the Branding agent's pure parts: reading colours from a picture, checking the picture, the rule-based fallback, and
// sanitising what the AI returns. No database or network needed.
//   npx tsx scripts/branding-agent-test.ts
import { PNG } from "pngjs";
import { extractPalette, fallbackBrand, sanitizeBrandProposal, snapToPalette, normaliseHex, hexToRgb, distance, BRAND_FONTS } from "../lib/brandPalette";
import { prepareBrandImage, BrandImageError } from "../lib/brandImage";
import { proposeBranding } from "../lib/aiBranding";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${name}${detail ? " :: " + detail : ""}`);
}

type Block = { x: number; y: number; w: number; h: number; rgb: [number, number, number]; a?: number };
function makePng(w: number, h: number, bg: [number, number, number, number], blocks: Block[]): Buffer {
  const png = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) { png.data[i * 4] = bg[0]; png.data[i * 4 + 1] = bg[1]; png.data[i * 4 + 2] = bg[2]; png.data[i * 4 + 3] = bg[3]; }
  for (const b of blocks) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
    const i = (y * w + x) * 4;
    png.data[i] = b.rgb[0]; png.data[i + 1] = b.rgb[1]; png.data[i + 2] = b.rgb[2]; png.data[i + 3] = b.a ?? 255;
  }
  return PNG.sync.write(png);
}
const hexOf = (rgb: [number, number, number]) => "#" + rgb.map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
const near = (a: string, b: string, d = 6) => distance(hexToRgb(a)!, hexToRgb(b)!) <= d;

// A logo: white background, a teal block (50%), an orange block (20%), a little black text (5%).
const TEAL: [number, number, number] = [15, 111, 120], ORANGE: [number, number, number] = [224, 122, 63];
const logo = makePng(100, 100, [255, 255, 255, 255], [
  { x: 0, y: 0, w: 100, h: 50, rgb: TEAL },
  { x: 0, y: 50, w: 100, h: 20, rgb: ORANGE },
  { x: 0, y: 70, w: 100, h: 5, rgb: [10, 10, 10] },
]);

// ---------- palette ----------
const prepared = prepareBrandImage(logo);
const pal = prepared.palette;
check("the dominant colour is the teal, measured exactly", pal[0] && near(pal[0].hex, hexOf(TEAL), 2), pal.map((c) => c.hex).join(" "));
check("the orange is found, second", pal[1] && near(pal[1].hex, hexOf(ORANGE), 2));
check("shares add up sensibly", Math.abs(pal[0].share - 0.5) < 0.02 && Math.abs(pal[1].share - 0.2) < 0.02);
check("chromatic colours come before white and black", pal.slice(0, 2).every((c) => !c.neutral) && pal.slice(2).every((c) => c.neutral));
check("white and black are kept but marked neutral", pal.some((c) => c.neutral && near(c.hex, "#FFFFFF", 4)) && pal.some((c) => c.neutral && c.hex < "#202020"));
check("a flat one-colour picture gives that colour", (() => { const p = extractPalette(PNG.sync.read(makePng(20, 20, [200, 30, 40, 255], [])).data); return p.length === 1 && near(p[0].hex, "#C81E28", 2); })());
const noisy = (() => { const png = new PNG({ width: 60, height: 60 }); for (let i = 0; i < 3600; i++) { png.data[i * 4] = 30 + (i * 7) % 9; png.data[i * 4 + 1] = 90 + (i * 5) % 9; png.data[i * 4 + 2] = 160 + (i * 3) % 9; png.data[i * 4 + 3] = 255; } return PNG.sync.write(png); })();
check("noise around one colour is merged into one colour", prepareBrandImage(noisy).palette.length === 1);
check("transparent pixels are ignored", (() => { const p = extractPalette(PNG.sync.read(makePng(40, 40, [0, 0, 0, 0], [{ x: 0, y: 0, w: 40, h: 10, rgb: TEAL }])).data); return p.length === 1 && near(p[0].hex, hexOf(TEAL), 2); })());

// ---------- the picture is checked before it is decoded ----------
const bad = (buf: Buffer) => { try { prepareBrandImage(buf); return false; } catch (e) { return e instanceof BrandImageError; } };
check("something that is not a PNG is refused", bad(Buffer.from("<svg></svg>".padEnd(80, " "))));
check("a JPEG is refused (the browser converts it first)", bad(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)])));
check("a PNG whose header claims a huge size is refused before decoding", (() => { const b = Buffer.from(logo); b.writeUInt32BE(30000, 16); b.writeUInt32BE(30000, 20); return bad(b); })());
check("a truncated PNG is refused", bad(logo.subarray(0, 60)));
check("a fully transparent picture is refused", bad(makePng(20, 20, [0, 0, 0, 0], [])));
check("an oversize file is refused", bad(Buffer.concat([logo, Buffer.alloc(2 * 1024 * 1024)])));

// ---------- transparency: the AI sees the logo on a backdrop it shows up on ----------
const whiteOnClear = makePng(40, 40, [0, 0, 0, 0], [{ x: 0, y: 0, w: 40, h: 40, rgb: [250, 250, 250] }, { x: 0, y: 0, w: 40, h: 5, rgb: [0, 0, 0], a: 0 }]);
const seeThrough = makePng(40, 40, [0, 0, 0, 0], [{ x: 5, y: 5, w: 30, h: 30, rgb: [245, 245, 245] }]);
const lightLogo = prepareBrandImage(seeThrough);
check("a see-through picture is flagged", lightLogo.transparent && !prepareBrandImage(logo).transparent);
check("a light logo is shown on a dark backdrop", (() => { const out = PNG.sync.read(lightLogo.visionPng); return out.data[3] === 255 && out.data[0] < 80; })());
check("a dark logo is shown on white", (() => { const t = prepareBrandImage(makePng(40, 40, [0, 0, 0, 0], [{ x: 5, y: 5, w: 30, h: 30, rgb: TEAL }])); const out = PNG.sync.read(t.visionPng); return out.data[0] === 255 && out.data[1] === 255; })());
void whiteOnClear;

// ---------- the rule-based fallback ----------
const fb = fallbackBrand(pal, "Harbor Safety Academy");
check("fallback: primary is the dominant brand colour", near(fb.primary_color, hexOf(TEAL), 4), fb.primary_color);
check("fallback: accent is the other brand colour", near(fb.accent_color, hexOf(ORANGE), 4), fb.accent_color);
check("fallback: the three roles are different colours", distance(hexToRgb(fb.primary_color)!, hexToRgb(fb.secondary_color)!) >= 40 && distance(hexToRgb(fb.accent_color)!, hexToRgb(fb.secondary_color)!) >= 40 && distance(hexToRgb(fb.accent_color)!, hexToRgb(fb.primary_color)!) >= 40);
check("fallback: named after the academy, with a standard font", fb.name === "Harbor Safety Academy brand" && fb.font_heading === "Inter");
const pale = fallbackBrand([{ hex: "#FFE9A8", share: 0.9, neutral: false }], "Pale");
check("a pale brand colour is deepened so white text is readable", (() => { const [r, g, b] = hexToRgb(pale.primary_color)!; return (r + g + b) / 3 < 170; })(), pale.primary_color);
const mono = fallbackBrand(extractPalette(PNG.sync.read(makePng(30, 30, [255, 255, 255, 255], [{ x: 0, y: 0, w: 30, h: 15, rgb: [20, 20, 20] }])).data), "Mono");
check("a black-and-white logo still gives three distinct colours", new Set([mono.primary_color, mono.secondary_color, mono.accent_color]).size === 3, [mono.primary_color, mono.secondary_color, mono.accent_color].join(" "));

// ---------- sanitising what the AI returns ----------
const ai = sanitizeBrandProposal({ name: "  Harbour Teal  ", primary_color: "#107078", secondary_color: "#d9531b", accent_color: "#E27B40", font_heading: "Poppins", summary: "Teal for trust, orange for energy." }, pal, "Harbor");
check("AI colours close to measured ones snap to the exact measured value", ai.primary_color === pal[0].hex && ai.accent_color === pal[1].hex, `${ai.primary_color} ${ai.accent_color}`);
check("a valid font and name and summary are kept", ai.font_heading === "Poppins" && ai.name === "Harbour Teal" && ai.summary.startsWith("Teal for trust"));
const junk = sanitizeBrandProposal({ name: "<script>alert(1)</script>".repeat(10), primary_color: "red", secondary_color: 5, accent_color: "javascript:alert(1)", font_heading: "Comic Sans", summary: null }, pal, "Harbor");
check("junk colours fall back to rule-based ones, all real hex codes", [junk.primary_color, junk.secondary_color, junk.accent_color].every((c) => /^#[0-9A-F]{6}$/.test(c)));
check("an unknown font falls back to Inter", junk.font_heading === "Inter");
check("markup in the name is removed and the name is short", !/[<>]/.test(junk.name) && junk.name.length <= 60);
check("garbage that isn't an object still gives a full proposal", (() => { const p = sanitizeBrandProposal("nonsense", pal, "Harbor"); return /^#/.test(p.primary_color) && !!p.name && !!p.summary && (BRAND_FONTS as readonly string[]).includes(p.font_heading); })());
const light = sanitizeBrandProposal({ primary_color: "#FFFFFF", secondary_color: "#FFFFFF", accent_color: "#FFFFFF", font_heading: "Inter", name: "x", summary: "y" }, pal, "Harbor");
check("a white primary is made dark enough for white text", (() => { const [r, g, b] = hexToRgb(light.primary_color)!; return (r + g + b) / 3 < 170; })(), light.primary_color);
check("identical colours from the AI are made different", new Set([light.primary_color, light.secondary_color, light.accent_color]).size === 3);
check("normaliseHex handles 3-digit, no hash and bad input", normaliseHex("abc") === "#AABBCC" && normaliseHex("#a1b2c3") === "#A1B2C3" && normaliseHex("#12345") === null && normaliseHex(null) === null);
check("snapToPalette leaves a far-away colour alone", snapToPalette("#00FF00", pal) === "#00FF00");

async function main() {
// ---------- proposeBranding with a fake model ----------
const seen: { png: number; colours: number; name: string }[] = [];
const fake = async (input: { png: Buffer; palette: unknown[]; academyName: string }) => {
  seen.push({ png: input.png.length, colours: input.palette.length, name: input.academyName });
  return { name: "Fake", primary_color: "#0F6F78", secondary_color: "#1B3A40", accent_color: "#E07A3F", font_heading: "Montserrat", summary: "ok" };
};
const proposed = await proposeBranding({ png: prepared.visionPng, palette: pal, academyName: "Harbor", timeoutMs: 1000 }, fake);
check("the model is given the picture, the measured colours and the academy name", seen.length === 1 && seen[0].png > 50 && seen[0].colours === pal.length && seen[0].name === "Harbor");
check("its answer comes back sanitised", proposed.font_heading === "Montserrat" && /^#[0-9A-F]{6}$/.test(proposed.primary_color));
const threw = await proposeBranding({ png: prepared.visionPng, palette: pal, academyName: "Harbor", timeoutMs: 1000 }, async () => { throw new Error("boom"); }).then(() => false, () => true);
check("a model failure is raised (the action then uses the fallback)", threw);

}

main().then(() => {
  console.log(failures ? `${failures} branding agent check(s) FAILED` : "All branding agent checks passed.");
  process.exit(failures ? 1 : 0);
});
