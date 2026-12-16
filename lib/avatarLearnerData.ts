// What the learner's course page needs from the avatar studio: the ready videos on this course (one for the course, one per module)
// and whether the learner may ask the course's presenter questions.
import { CourseAvatar, Presenters, Sessions, type SessionView } from "@/lib/avatarStore";
import { photoUrl, usablePhoto } from "@/lib/avatarPhotos";
import { Library } from "@/lib/avatarLibrary";
import { academyHasAvatars } from "@/lib/avatarAccess";

export interface LearnerAvatar {
  intro: SessionView | null;
  byModule: Map<string, SessionView>;
  /** live = a real-human library avatar the learner talks to; otherwise the learner types and gets a clip back */
  qa: { presenterName: string; photoUrl: string; live: boolean } | null;
}

export async function learnerAvatarData(academyId: string, courseId: string): Promise<LearnerAvatar> {
  if (!(await academyHasAvatars(academyId))) return { intro: null, byModule: new Map(), qa: null };
  const [ready, settings] = await Promise.all([Sessions.readyForCourse(courseId), CourseAvatar.get(courseId)]);
  const sessions = ready.filter((s) => s.academy_id === academyId && s.duration_seconds !== null && !!s.video_job_id);
  const byModule = new Map<string, SessionView>();
  let intro: SessionView | null = null;
  for (const s of sessions) {
    if (s.module_id) {
      if (!byModule.has(s.module_id)) byModule.set(s.module_id, s);
    } else if (!intro) intro = s;
  }
  let qa: LearnerAvatar["qa"] = null;
  if (settings?.qa_enabled && settings.presenter_id) {
    const p = await Presenters.byId(settings.presenter_id);
    if (p && p.academy_id === academyId && p.library_id) {
      const a = await Library.byId(p.library_id);
      if (a && a.active) qa = { presenterName: p.name, photoUrl: Library.imageSrc(a), live: true };
    } else {
      const photo = p && p.academy_id === academyId ? await usablePhoto(academyId, p.photo_id) : null;
      if (p && photo) qa = { presenterName: p.name, photoUrl: photoUrl(photo), live: false };
    }
  }
  return { intro, byModule, qa };
}
