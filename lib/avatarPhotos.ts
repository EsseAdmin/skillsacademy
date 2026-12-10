// The photo library presenters are made from: the platform's photos (every academy can pick one) and each academy's own.
import { queryAll, queryOne, exec, newId, nowIso } from "@/lib/db";
export type VoiceGender = "female" | "male";

export interface TutorPhotoRow {
  id: string;
  academy_id: string | null;
  label: string;
  gender: VoiceGender;
  file_path: string;
  rights_note: string | null;
  is_active: number;
  uploaded_by: string | null;
  created_at: string;
}

export const PHOTO_MAX_BYTES = 4 * 1024 * 1024;
export const PHOTO_ACADEMY_MAX = 12;
export const PHOTO_PLATFORM_MAX = 60;
export const PHOTO_BATCH_MAX = 12;
export const PHOTO_EXTS = ["png", "jpg", "webp"] as const;

export function cleanLabel(raw: unknown, fallback = "Photo"): string {
  const s = String(raw ?? "").replace(/\.[a-z0-9]{2,4}$/i, "").replace(/[\u0000-\u001f<>]/g, " ").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return s || fallback;
}
export const cleanGender = (v: unknown): VoiceGender => (v === "male" ? "male" : "female");
export function cleanRightsNote(raw: unknown): string {
  return String(raw ?? "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 300);
}

export function photoUrl(p: Pick<TutorPhotoRow, "id" | "created_at">): string {
  return `/api/avatar-photo/${p.id}?v=${encodeURIComponent(p.created_at)}`;
}

export const TutorPhotos = {
  async byId(id: string): Promise<TutorPhotoRow | undefined> {
    return queryOne<TutorPhotoRow>("SELECT * FROM tutor_photos WHERE id = $1", [id]);
  },
  /** The platform's library. Academies only ever see the active ones; the Super Admin sees all. */
  async listPlatform(activeOnly: boolean): Promise<TutorPhotoRow[]> {
    return queryAll<TutorPhotoRow>(
      `SELECT * FROM tutor_photos WHERE academy_id IS NULL ${activeOnly ? "AND is_active = 1" : ""} ORDER BY gender, label, created_at`
    );
  },
  async listForAcademy(academyId: string): Promise<TutorPhotoRow[]> {
    return queryAll<TutorPhotoRow>("SELECT * FROM tutor_photos WHERE academy_id = $1 ORDER BY created_at DESC", [academyId]);
  },
  async count(academyId: string | null): Promise<number> {
    const r = academyId
      ? await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM tutor_photos WHERE academy_id = $1", [academyId])
      : await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM tutor_photos WHERE academy_id IS NULL");
    return r?.n ?? 0;
  },
  async create(p: { academyId: string | null; label: string; gender: VoiceGender; filePath: string; rightsNote: string; uploadedBy: string | null; active?: boolean }): Promise<TutorPhotoRow> {
    const id = newId();
    await exec(
      "INSERT INTO tutor_photos (id, academy_id, label, gender, file_path, rights_note, uploaded_by, created_at, is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
      // an academy's own photo can be chosen straight away; the platform's stay off until the Super Admin has checked them and switched them on
      [id, p.academyId, cleanLabel(p.label), cleanGender(p.gender), p.filePath, p.rightsNote, p.uploadedBy, nowIso(), (p.active ?? p.academyId !== null) ? 1 : 0]
    );
    return (await TutorPhotos.byId(id))!;
  },
  async update(id: string, p: { label?: string; gender?: VoiceGender }): Promise<void> {
    const cur = await TutorPhotos.byId(id);
    if (!cur) return;
    await exec("UPDATE tutor_photos SET label = $1, gender = $2 WHERE id = $3", [p.label !== undefined ? cleanLabel(p.label, cur.label) : cur.label, p.gender ? cleanGender(p.gender) : cur.gender, id]);
  },
  async setActive(id: string, active: boolean): Promise<void> {
    await exec("UPDATE tutor_photos SET is_active = $1 WHERE id = $2", [active ? 1 : 0, id]);
  },
  /** Deletes the row (and clears it from any academy that had picked it); returns the stored file's key so the caller can remove the file. */
  async remove(id: string): Promise<string | null> {
    const cur = await TutorPhotos.byId(id);
    if (!cur) return null;
    await exec("DELETE FROM tutor_photos WHERE id = $1", [id]);
    return cur.file_path;
  },
};

/** A photo an academy may use for a presenter: its own, or a switched-on platform photo. Anything else (another academy's, switched off, deleted) is null. */
export async function usablePhoto(academyId: string, photoId: string | null | undefined): Promise<TutorPhotoRow | null> {
  if (!photoId) return null;
  const p = await TutorPhotos.byId(photoId);
  if (!p) return null;
  if (p.academy_id === null) return p.is_active ? p : null;
  return p.academy_id === academyId ? p : null;
}

/** Number of presenters using a photo (a photo that presenters use can't be deleted from under them). */
export async function photoInUse(photoId: string): Promise<number> {
  const r = await queryOne<{ n: number }>("SELECT count(*)::int AS n FROM avatar_presenters WHERE photo_id = $1", [photoId]);
  return r?.n ?? 0;
}
