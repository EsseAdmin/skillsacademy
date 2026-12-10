# SkillsAcademy avatar render worker

The website never makes avatar video itself. It keeps a queue of render jobs; this worker, which you run on a machine you control (normally one with a GPU), pulls jobs, makes each one into a talking MP4 of the presenter's photo, and uploads it. Nothing is sent to a third-party avatar service.

```
website (Netlify)  <--- HTTPS, bearer token --->  worker (your GPU box)
  queue, scripts,                                  poll -> photo -> TTS per scene -> lip-sync per scene
  access control, minutes                          -> ffmpeg join -> upload in 4 MiB parts -> complete
```

The worker is plain Python 3.9+ (standard library only, nothing to `pip install`) plus `ffmpeg` and `ffprobe`. It only makes outgoing HTTPS calls, so it needs no open ports and works behind NAT.

## Quick start (demo engines, any machine with ffmpeg)

1. In the website: **Super Admin > Avatar engine > Create a worker token**. Copy it now (only a hash is stored).
2. `AVATAR_APP_URL=https://your-site.netlify.app AVATAR_WORKER_TOKEN=sa_avw_... python3 avatar_worker.py`

With no engine configured the worker uses the **demo** back ends: a tone for speech and a simple moving still for the face. That proves the whole pipeline (queue, upload, playback, minutes) but is **not real avatar quality**. Add real engines below.

## Environment variables

| Variable | Meaning |
|---|---|
| `AVATAR_APP_URL`, `AVATAR_WORKER_TOKEN` | Website address and the token from Super Admin > Avatar engine (required). |
| `TTS` | `piper`, `command` or `demo`. Default: `piper` if `PIPER_VOICES_DIR` is set, else `demo`. |
| `PIPER_VOICES_DIR`, `PIPER_BIN` | Folder of Piper voices (`name.onnx` + `name.onnx.json`) and the `piper` executable. `PIPER_DEFAULT_EN=voice-id` picks a default per language. |
| `TTS_CMD`, `TTS_VOICES` | For `TTS=command`: any text-to-speech program. `TTS_VOICES` lists `id:language:gender` separated by commas. |
| `LIPSYNC` | `command` or `demo`. Default: `command` if `LIPSYNC_CMD` is set. |
| `LIPSYNC_CMD`, `LIPSYNC_TIMEOUT` | Command template with `{image} {audio} {out} {out_dir}` placeholders; timeout in seconds (default 1800). |
| `POLL_SECONDS` | Idle poll interval (default 10; backs off to 60 after 15 minutes idle). |
| `AVATAR_SIZE` | Output square size in pixels (default 512). |
| `MAX_VIDEO_SECONDS` | Longest video this worker will take (default 1500). |
| `WORKER_NAME`, `WORK_DIR` | Label shown in Super Admin; scratch folder (default: system temp). |

Commands never go through a shell: the template is split once into arguments and placeholders are filled per argument, so a script's text can never inject a command.

## Choosing real engines (starting points, **unverified**)

I could not run a GPU model in the development environment, so the recipes below are starting points to test, not tested configurations. Check each model's licence before using it commercially.

- **Speech:** [Piper](https://github.com/rhasspy/piper) runs on CPU, is fast, and has many languages. Check each voice's own licence.
- **Lip-sync (photo + audio to talking video).** Candidates: MuseTalk, LatentSync, SadTalker, Wav2Lip. Wire one in with `LIPSYNC_CMD`, for example `LIPSYNC_CMD="python3 /opt/musetalk/run.py --image {image} --audio {audio} --out {out}"`. The command must write an MP4 to `{out}`. **Wav2Lip is non-commercial** and unsuitable for a paid product. Quality and licence terms change; read the current repository before choosing.
- **Cost:** a rendered minute usually takes one to several minutes of GPU time depending on the model. Rent by the hour (or use spot instances) and stop the box when the queue is empty; the worker backs off its polling when idle, but an always-on GPU is the main running cost.

## Operating it

- Jobs are claimed atomically; a job with no heartbeat for 10 minutes goes back in the queue (3 attempts). Answer clips (learner questions) are served before lesson renders.
- Revoke a token in Super Admin > Avatar engine and the worker stops at its next call.
- Tests: `python3 -m unittest test_worker` (15 tests, no GPU needed).
