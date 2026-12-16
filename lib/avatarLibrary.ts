// The platform's library of real-human presenters (Anam's stock avatars). Academy staff pick one and assign it to a course or module;
// the platform owner can switch avatars off, reorder them or add one by its Anam id. The first time the library is read it is filled
// with the starter set below (once: avatars the owner removes stay removed).
import { queryAll, queryOne, exec, newId, nowIso } from "@/lib/db";
import { PlatformSettings } from "@/lib/queries";
import { allowedPortraitUrl, cleanName, cleanProviderId, readVoiceMap, type Gender } from "@/lib/avatarRules";

export interface LibraryAvatar {
  id: string;
  provider: string;
  provider_avatar_id: string;
  name: string;
  description: string;
  gender: Gender;
  image_url: string;
  voices_json: string;
  active: number;
  sort_order: number;
  created_at: string;
}

// Anam stock voices (English: British; the others: the platform's default voice for that language and gender).
const V = {
  f: { en: ["c48ee44f-5050-11f1-9076-5e955d484d11", "c48c9810-5050-11f1-9076-5e955d484d11", "c48e258f-5050-11f1-9076-5e955d484d11"], fr: "8d276fed-4fc0-11f1-84b0-52bacf74fa75", es: "8f90e9ac-4fc0-11f1-84b0-52bacf74fa75", de: "5325f90e-07bb-4e6e-a5ff-9f620a78ae38", pt: "ad37480c-57ae-49ee-be8a-bd46279ce97c" },
  m: { en: ["c48da1d3-5050-11f1-9076-5e955d484d11", "c48de5a2-5050-11f1-9076-5e955d484d11", "c48d1f07-5050-11f1-9076-5e955d484d11"], fr: "8e67ed57-4fc0-11f1-84b0-52bacf74fa75", es: "8f80e347-4fc0-11f1-84b0-52bacf74fa75", de: "c8c57b64-9522-4cd9-98d7-27b6c9d52905", pt: "8eefd88d-4fc0-11f1-84b0-52bacf74fa75" },
};
function voicesFor(gender: "f" | "m", i: number): Record<string, string> {
  const g = V[gender];
  return { en: g.en[i % g.en.length], fr: g.fr, es: g.es, de: g.de, pt: g.pt };
}

/** The starter voices for a new library avatar of this gender (the owner can't edit them in the UI yet; an avatar added by id gets these). */
export const defaultVoices = (gender: Gender, i = 0) => voicesFor(gender === "male" ? "m" : "f", i);

const img = (id: string) => `https://lab.anam.ai/api/avatars/${id}/image/portrait`;
type Seed = { id: string; name: string; g: "f" | "m"; d: string };
const SEED: Seed[] = [
  { id: "edf6fdcb-acab-44b8-b974-ded72665ee26", name: "Mia", g: "f", d: "Long dark hair, black top, calm studio look" },
  { id: "cc97774e-853d-4ca0-b31c-d1d927251b00", name: "Hana", g: "f", d: "Hair pulled back, orange sweater, friendly and clear" },
  { id: "9ed85ab6-595b-4491-8f55-94379560e1cf", name: "Simon", g: "m", d: "Glasses, black turtleneck, thoughtful and approachable" },
  { id: "8bbf1f70-c286-4da9-8bd7-e99fcf9834a6", name: "Robert", g: "m", d: "Mature, blue suit jacket, corporate and authoritative" },
  { id: "071b0286-4cce-4808-bee2-e642f1062de3", name: "Liv", g: "f", d: "Curly brown hair, beige blazer, professional" },
  { id: "6cc28442-cccd-42a8-b6e4-24b7210a09c5", name: "Gabriel", g: "m", d: "Salt-and-pepper hair and beard, calm and experienced" },
  { id: "27e12daa-50fc-4384-93c2-ebca73f1f78d", name: "Anne", g: "f", d: "Short dark hair, navy top, modern office" },
  { id: "dc9aa3e1-32f2-499e-9921-ecabac1076fc", name: "Bella", g: "f", d: "Long brown hair, striped shirt and blazer" },
  { id: "8a339c9f-0666-46bd-ab27-e90acd0409dc", name: "Finn", g: "m", d: "Trimmed beard, blue shirt, relaxed and friendly" },
  { id: "6dbc1e47-7768-403e-878a-94d7fcc3677b", name: "Sophie", g: "f", d: "Red hair, grey turtleneck, bright and welcoming" },
  { id: "ecfb2ddb-80ec-4526-88a7-299a4738957c", name: "Hunter", g: "m", d: "Young, short brown hair, green shirt, casual" },
  { id: "edcb8f1a-334f-4cdb-871c-5c513db806a7", name: "Julia", g: "f", d: "Grey hair pulled back, sweater and collar, wise and warm" },
  { id: "ccf00c0e-7302-455b-ace2-057e0cf58127", name: "Kevin", g: "m", d: "Short dark hair, green quarter-zip, easy-going" },
  { id: "ae2ea8c1-db28-47e3-b6ea-493e4ed3c554", name: "Layla", g: "f", d: "Long straight hair, grey blazer, smart-casual" },
  { id: "19d18eb0-5346-4d50-a77f-26b3723ed79d", name: "Richard", g: "m", d: "Grey hair, light suit, senior and polished" },
  { id: "81b70170-2e80-4e4b-a6fb-e04ac110dc4b", name: "William", g: "m", d: "Older, grey hair, blue suit, distinguished" },
];

const SEEDED_KEY = "avatar_library_seeded";

export const Library = {
  /** Fills the library with the starter avatars the first time it is read. */
  async ensureSeeded(): Promise<void> {
    if ((await PlatformSettings.get(SEEDED_KEY, "")) === "1") return;
    // Claim the flag first, so two requests at once don't both insert.
    await PlatformSettings.set(SEEDED_KEY, "1");
    let f = 0, m = 0;
    for (const [i, s] of SEED.entries()) {
      const idx = s.g === "f" ? f++ : m++;
      await exec(
        `INSERT INTO avatar_library (id, provider, provider_avatar_id, name, description, gender, image_url, voices_json, active, sort_order, created_at)
         VALUES ($1,'anam',$2,$3,$4,$5,$6,$7,1,$8,$9) ON CONFLICT (provider, provider_avatar_id) DO NOTHING`,
        [newId(), s.id, s.name, s.d, s.g === "f" ? "female" : "male", img(s.id), JSON.stringify(voicesFor(s.g, idx)), i, nowIso()]
      );
    }
  },
  async list(activeOnly = true): Promise<LibraryAvatar[]> {
    await Library.ensureSeeded();
    return queryAll<LibraryAvatar>(`SELECT * FROM avatar_library ${activeOnly ? "WHERE active = 1" : ""} ORDER BY sort_order, name`);
  },
  async byId(id: string): Promise<LibraryAvatar | undefined> {
    return queryOne<LibraryAvatar>("SELECT * FROM avatar_library WHERE id = $1", [id]);
  },
  async setActive(id: string, active: boolean): Promise<void> {
    await exec("UPDATE avatar_library SET active = $1 WHERE id = $2", [active ? 1 : 0, id]);
  },
  async move(id: string, dir: -1 | 1): Promise<void> {
    const all = await Library.list(false);
    const i = all.findIndex((a) => a.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= all.length) return;
    const order = all.map((a) => a.id);
    [order[i], order[j]] = [order[j], order[i]];
    for (const [n, aid] of order.entries()) await exec("UPDATE avatar_library SET sort_order = $1 WHERE id = $2", [n, aid]);
  },
  /** Adds an avatar the owner has created or picked in Anam Lab. Its portrait may only come from the provider's own hosts. */
  async add(p: { providerAvatarId: string; name: string; description: string; gender: Gender; imageUrl: string; voices: Record<string, string> }): Promise<LibraryAvatar> {
    const pid = cleanProviderId(p.providerAvatarId);
    if (!pid) throw new Error("That isn't an Anam avatar id (it looks like 8f2c…-…-…).");
    const existing = await queryOne<LibraryAvatar>("SELECT * FROM avatar_library WHERE provider = 'anam' AND provider_avatar_id = $1", [pid]);
    if (existing) return existing;
    const id = newId();
    const max = (await queryOne<{ n: number }>("SELECT COALESCE(max(sort_order), -1)::int AS n FROM avatar_library"))?.n ?? -1;
    await exec(
      `INSERT INTO avatar_library (id, provider, provider_avatar_id, name, description, gender, image_url, voices_json, active, sort_order, created_at)
       VALUES ($1,'anam',$2,$3,$4,$5,$6,$7,1,$8,$9)`,
      [id, pid, cleanName(p.name, "Presenter"), String(p.description ?? "").replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 200), p.gender === "male" || p.gender === "female" ? p.gender : "neutral", allowedPortraitUrl(p.imageUrl) || img(pid), JSON.stringify(p.voices), max + 1, nowIso()]
    );
    return (await Library.byId(id))!;
  },
  async setVoices(id: string, voices: Record<string, string>): Promise<void> {
    await exec("UPDATE avatar_library SET voices_json = $1 WHERE id = $2", [JSON.stringify(voices), id]);
  },
  voices(a: Pick<LibraryAvatar, "voices_json">) {
    return readVoiceMap(a.voices_json);
  },
  /** The URL the browser uses for a portrait (our own proxy, so the page needs no outside image host). */
  imageSrc(a: Pick<LibraryAvatar, "id" | "created_at">): string {
    return `/api/avatar-library-image/${a.id}?v=${encodeURIComponent(a.created_at)}`;
  },
};
