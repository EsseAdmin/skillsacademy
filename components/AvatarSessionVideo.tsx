// A ready avatar session on a learner's page (server component): the video with its chapters and transcript.
import AvatarVideoPlayer from "@/components/AvatarVideoPlayer";
import type { SessionView } from "@/lib/avatarStore";
import type { TFunction } from "@/lib/i18n";
import { formatDuration } from "@/lib/avatarRules";

export default function AvatarSessionVideo({ s, t, heading }: { s: SessionView; t: TFunction; heading?: string }) {
  const times = s.scene_times;
  const scenes = s.scenes.map((sc, i) => ({ title: sc.title, text: sc.text, start: times.length === s.scenes.length ? times[i].start : null }));
  return (
    <div className="mt-3 rounded-lg border border-gray-200 p-3 bg-white" data-testid={`avatar-session-${s.id}`}>
      <div className="text-sm font-semibold text-gray-900 mb-2">
        🎬 {heading ?? t("av_watch_title", { name: s.presenter_name ?? "" })}
        {s.duration_seconds ? <span className="ml-2 font-normal text-xs text-gray-500">{formatDuration(s.duration_seconds)}</span> : null}
      </div>
      <AvatarVideoPlayer src={`/api/avatar-video/${s.video_job_id}`} scenes={scenes} title={s.title} chaptersLabel={t("av_chapters")} transcriptLabel={t("av_transcript")} />
    </div>
  );
}
