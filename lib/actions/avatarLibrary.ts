"use server";

// The Super Admin's side of the real-human avatar library: switch avatars on or off, reorder them, add one by its Anam avatar id, and
// check that the platform's connection to Anam works. Nothing here ever returns or logs the API key.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdminSession } from "@/lib/authz";
import { saHref } from "@/lib/superAdminPath";
import { Anam, AnamError, anamConfigured } from "@/lib/anamApi";
import { Library, defaultVoices } from "@/lib/avatarLibrary";
import { allowedPortraitUrl, cleanProviderId } from "@/lib/avatarRules";

const enc = encodeURIComponent;
const BASE = () => saHref("/super-admin/avatar-library");

export async function setLibraryAvatarActive(id: string, active: boolean): Promise<void> {
  await requireSuperAdminSession();
  await Library.setActive(String(id), !!active);
  revalidatePath(BASE());
  redirect(`${BASE()}?saved=1`);
}

export async function moveLibraryAvatar(id: string, dir: number): Promise<void> {
  await requireSuperAdminSession();
  await Library.move(String(id), dir < 0 ? -1 : 1);
  revalidatePath(BASE());
  redirect(`${BASE()}`);
}

/** Adds an avatar by its Anam id (made or picked in Anam Lab); its name, description and portrait are read from Anam. */
export async function addLibraryAvatar(formData: FormData): Promise<void> {
  await requireSuperAdminSession();
  const back = (q: string) => redirect(`${BASE()}?${q}`);
  const id = cleanProviderId(formData.get("avatar_id"));
  if (!id) return back("error=" + enc("That isn't an Anam avatar id. It looks like 8f2c1a3e-…-… (find it in Anam Lab)."));
  const gender = formData.get("gender") === "male" ? "male" : "female";
  let name = "", description = "", image = "";
  if (anamConfigured()) {
    try {
      const a = await Anam.getAvatar(id);
      name = a.displayName ?? "";
      description = a.description ?? "";
      image = allowedPortraitUrl(a.portraitImageUrl) || allowedPortraitUrl(a.imageUrl);
    } catch (e) {
      return back("error=" + enc(e instanceof AnamError && e.status === 404 ? "Anam doesn't know that avatar id for this account." : "Couldn't look the avatar up at Anam. Try again."));
    }
  }
  const typed = String(formData.get("name") || "").trim();
  await Library.add({ providerAvatarId: id, name: typed || name || "Presenter", description, gender, imageUrl: image, voices: defaultVoices(gender) });
  revalidatePath(BASE());
  back("added=1");
}

/** "Test connection": asks Anam for one avatar. Shows whether the key works, never the key. */
export async function testAnamConnection(): Promise<void> {
  await requireSuperAdminSession();
  if (!anamConfigured()) redirect(`${BASE()}?error=${enc("ANAM_API_KEY isn't set. Add it in Netlify → Site configuration → Environment variables, then redeploy.")}`);
  try {
    await Anam.listAvatars(1);
  } catch (e) {
    const msg = e instanceof AnamError && (e.status === 401 || e.status === 403) ? "Anam rejected the key. Check ANAM_API_KEY." : e instanceof AnamError ? e.message : "Couldn't reach Anam.";
    redirect(`${BASE()}?error=${enc(msg)}`);
  }
  redirect(`${BASE()}?connected=1`);
}
