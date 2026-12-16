#!/usr/bin/env python3
"""The SkillsAcademy avatar render worker.

Run this on a machine with a GPU (or, with the demo back ends, anywhere with ffmpeg). It asks the website for render jobs, makes
each one into a talking MP4 of the presenter's photo, and sends the video back in 4 MiB pieces. It needs only Python 3.9+ and
ffmpeg: no pip packages of its own. See README.md.

    AVATAR_APP_URL=https://your-site.netlify.app AVATAR_WORKER_TOKEN=sa_avw_... python3 avatar_worker.py
"""
from __future__ import annotations

import json
import os
import re
import shutil
import socket
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

from engines import LipSync, RenderError, Tts, build_lipsync, build_tts, probe_duration, run

VERSION = "1.0.0"
PART_SIZE = 4 * 1024 * 1024  # must match PART_SIZE in lib/avatarRules.ts
HEARTBEAT_SECONDS = 45


def log(msg: str) -> None:
    print(time.strftime("%Y-%m-%d %H:%M:%S"), msg, flush=True)


class AuthError(Exception):
    pass


class Api:
    """The website's worker API (app/api/avatar-worker/*), over plain HTTPS with the bearer token."""

    def __init__(self, base: str, token: str, timeout: int = 90):
        self.base = base.rstrip("/")
        self.token = token
        self.timeout = timeout

    def _call(self, method: str, path: str, body: bytes | None = None, content_type: str = "application/json", retries: int = 3) -> tuple[int, bytes]:
        last: Exception | None = None
        for attempt in range(retries):
            req = urllib.request.Request(self.base + path, data=body, method=method)
            req.add_header("Authorization", f"Bearer {self.token}")
            if body is not None:
                req.add_header("Content-Type", content_type)
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as r:
                    return r.status, r.read()
            except urllib.error.HTTPError as e:
                data = e.read()
                if e.code == 401:
                    raise AuthError("the website refused the worker token (401): make a new one in Super Admin > Avatar engine") from e
                if e.code < 500 and e.code != 429:
                    return e.code, data  # a real answer ("no such job", "too large"...): don't retry
                last = e
            except (urllib.error.URLError, TimeoutError, ConnectionError, socket.timeout) as e:
                last = e
            time.sleep(min(20, 2 ** attempt * 2))
        raise RenderError(f"could not reach the website: {last}", True)

    def _json(self, method: str, path: str, payload: dict | None = None, retries: int = 3) -> tuple[int, dict]:
        status, data = self._call(method, path, json.dumps(payload).encode() if payload is not None else b"{}", retries=retries)
        try:
            return status, json.loads(data.decode() or "{}")
        except ValueError:
            return status, {}

    def claim(self, info: dict) -> dict | None:
        status, data = self._call("POST", "/api/avatar-worker/claim", json.dumps(info).encode(), retries=2)
        if status == 204:
            return None
        if status != 200:
            raise RenderError(f"claim failed with HTTP {status}", True)
        return json.loads(data.decode()).get("job")

    def photo(self, path: str) -> bytes:
        status, data = self._call("GET", path)
        if status != 200:
            raise RenderError(f"could not download the presenter's photo (HTTP {status})", True)
        return data

    def progress(self, job_id: str, pct: int, stage: str) -> None:
        try:
            self._json("POST", f"/api/avatar-worker/jobs/{job_id}/progress", {"progress": pct, "stage": stage}, retries=1)
        except Exception as e:  # a missed heartbeat must never kill a render
            log(f"progress update failed: {e}")

    def upload_part(self, job_id: str, idx: int, data: bytes) -> None:
        status, body = self._call("PUT", f"/api/avatar-worker/jobs/{job_id}/upload?part={idx}", data, content_type="application/octet-stream")
        if status != 200:
            raise RenderError(f"upload of piece {idx} was refused (HTTP {status}): {body[:120].decode(errors='replace')}", status >= 500)

    def complete(self, job_id: str, duration: float, nbytes: int, scenes: list[dict]) -> None:
        status, body = self._json("POST", f"/api/avatar-worker/jobs/{job_id}/complete", {"duration_seconds": duration, "bytes": nbytes, "scenes": scenes})
        if status != 200:
            raise RenderError(f"the website did not accept the finished video (HTTP {status}): {body.get('error', '')}", False)

    def fail(self, job_id: str, error: str, retryable: bool) -> None:
        try:
            self._json("POST", f"/api/avatar-worker/jobs/{job_id}/fail", {"error": error[:300], "retryable": retryable})
        except Exception as e:
            log(f"could not report the failure: {e}")


# ------------------------------------------------------------------ one render
def clean_speech(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def normalise(src: str, dst: str, size: int) -> None:
    """Every scene is brought to the same size, frame rate and audio format so the pieces join without re-encoding."""
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", src,
         "-vf", f"scale={size}:{size}:force_original_aspect_ratio=decrease,pad={size}:{size}:(ow-iw)/2:(oh-ih)/2:color=black,fps=25,format=yuv420p",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-c:a", "aac", "-ar", "44100", "-ac", "1", "-b:a", "96k", dst], timeout=900)


def render_job(job: dict, api: Api, tts: Tts, lipsync: LipSync, work: str, size: int, progress) -> tuple[str, float, list[dict]]:
    """Returns the MP4's path, its length in seconds, and the start/end second of each scene."""
    scenes = job.get("scenes") or []
    if not scenes:
        raise RenderError("the job has no scenes", False)
    photo_raw = os.path.join(work, "photo_raw")
    with open(photo_raw, "wb") as f:
        f.write(api.photo(job["photo_path"]))
    photo = os.path.join(work, "photo.png")
    progress(2, "preparing the photo")
    run(["ffmpeg", "-y", "-loglevel", "error", "-i", photo_raw, "-vf",
         f"scale={size}:{size}:force_original_aspect_ratio=decrease,pad={size}:{size}:(ow-iw)/2:(oh-ih)/2:color=black", "-frames:v", "1", photo], timeout=120)

    parts: list[str] = []
    times: list[dict] = []
    t = 0.0
    n = len(scenes)
    for i, scene in enumerate(scenes):
        text = clean_speech(scene.get("text"))
        if not text:
            raise RenderError(f"scene {i + 1} has no text", False)
        base = 5 + int(85 * i / n)
        span = 85 / n
        progress(base, f"scene {i + 1} of {n}: speech")
        wav = os.path.join(work, f"s{i}.wav")
        tts.speak(text, job.get("voice", ""), job.get("language", "en"), wav)
        padded = os.path.join(work, f"s{i}_pad.wav")
        run(["ffmpeg", "-y", "-loglevel", "error", "-i", wav, "-af", "apad=pad_dur=0.35", "-ar", "22050", "-ac", "1", padded], timeout=300)
        progress(base + int(span * 0.35), f"scene {i + 1} of {n}: face")
        raw = os.path.join(work, f"s{i}_raw.mp4")
        lipsync.render(photo, padded, raw, work)
        seg = os.path.join(work, f"s{i}.mp4")
        normalise(raw, seg, size)
        d = probe_duration(seg)
        times.append({"start": round(t, 2), "end": round(t + d, 2)})
        t += d
        parts.append(seg)
        for p in (wav, padded, raw):
            try:
                os.unlink(p)
            except OSError:
                pass
    progress(92, "joining the scenes")
    listing = os.path.join(work, "list.txt")
    with open(listing, "w", encoding="utf-8") as f:
        for p in parts:
            f.write("file '" + p.replace("'", "'\\''") + "'\n")
    out = os.path.join(work, "final.mp4")
    run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listing, "-c", "copy", "-movflags", "+faststart", out], timeout=900)
    return out, probe_duration(out), times


def upload_video(api: Api, job_id: str, path: str, progress) -> int:
    total = os.path.getsize(path)
    sent = 0
    with open(path, "rb") as f:
        idx = 0
        while True:
            chunk = f.read(PART_SIZE)
            if not chunk:
                break
            api.upload_part(job_id, idx, chunk)
            sent += len(chunk)
            idx += 1
            progress(93 + int(6 * sent / max(1, total)), "uploading")
    return total


class Heartbeat:
    """Tells the website the job is alive during a long step (a lip-sync model can run for minutes without a progress update)."""

    def __init__(self, api: Api, job_id: str):
        self.api, self.job_id = api, job_id
        self.pct, self.stage = 1, "starting"
        self._stop = threading.Event()
        self._t = threading.Thread(target=self._run, daemon=True)

    def set(self, pct: int, stage: str) -> None:
        self.pct, self.stage = pct, stage
        self.api.progress(self.job_id, pct, stage)

    def _run(self) -> None:
        while not self._stop.wait(HEARTBEAT_SECONDS):
            self.api.progress(self.job_id, self.pct, self.stage)

    def __enter__(self) -> "Heartbeat":
        self._t.start()
        return self

    def __exit__(self, *exc) -> None:
        self._stop.set()


def process_job(api: Api, job: dict, tts: Tts, lipsync: LipSync, size: int = 512, tmp_root: str | None = None) -> bool:
    """Renders, uploads and completes one job; reports a failure to the website instead of raising. Returns True on success."""
    jid = job["id"]
    work = tempfile.mkdtemp(prefix="avatar_", dir=tmp_root)
    log(f"job {jid} ({job.get('kind')}, {len(job.get('scenes') or [])} scenes) started")
    try:
        with Heartbeat(api, jid) as hb:
            path, duration, times = render_job(job, api, tts, lipsync, work, size, hb.set)
            nbytes = upload_video(api, jid, path, hb.set)
            api.complete(jid, duration, nbytes, times)
        log(f"job {jid} finished: {duration:.1f}s, {nbytes / 1e6:.1f} MB")
        return True
    except RenderError as e:
        log(f"job {jid} failed: {e}")
        api.fail(jid, str(e), e.retryable)
    except AuthError:
        raise
    except Exception as e:  # anything unexpected: report it, keep the worker alive
        log(f"job {jid} crashed: {e!r}")
        api.fail(jid, f"The worker hit an unexpected error: {type(e).__name__}", True)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return False


def main(argv: list[str]) -> int:
    env = dict(os.environ)
    base, token = env.get("AVATAR_APP_URL", ""), env.get("AVATAR_WORKER_TOKEN", "")
    if not base or not token:
        print("Set AVATAR_APP_URL and AVATAR_WORKER_TOKEN (see README.md).", file=sys.stderr)
        return 2
    if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
        print("ffmpeg and ffprobe must be installed.", file=sys.stderr)
        return 2
    try:
        tts, lipsync = build_tts(env), build_lipsync(env)
    except RenderError as e:
        print(f"Configuration problem: {e}", file=sys.stderr)
        return 2
    size = int(env.get("AVATAR_SIZE", "512"))
    poll = float(env.get("POLL_SECONDS", "10"))
    once = "--once" in argv
    api = Api(base, token)
    info = {
        "worker": env.get("WORKER_NAME", socket.gethostname()), "version": VERSION, "engine": f"{tts.name} + {lipsync.name}",
        "voices": [v.as_json() for v in tts.voices()], "max_seconds": int(env.get("MAX_VIDEO_SECONDS", "1500")),
    }
    if tts.name == "demo" or lipsync.name == "demo":
        log("NOTE: a demo back end is active: videos will have a tone instead of speech and/or a still face. Set up real models for production (README.md).")
    log(f"worker {VERSION} for {base} ({info['engine']}, {len(info['voices'])} voices)")
    idle_since = time.time()
    while True:
        try:
            job = api.claim(info)
        except AuthError as e:
            log(str(e))
            if once:
                return 1
            time.sleep(60)
            continue
        except RenderError as e:
            log(str(e))
            if once:
                return 1
            time.sleep(30)
            continue
        if job:
            try:
                process_job(api, job, tts, lipsync, size, env.get("WORK_DIR") or None)
            except AuthError as e:
                log(str(e))
                return 1
            idle_since = time.time()
            if once:
                return 0
            continue
        if once:
            return 0
        # Idle: ask often while work is likely (a learner may be waiting for an answer), less often after a quiet spell. Every ask is one
        # small request to the website, so a long-idle worker backs off to once a minute (it must still be seen at least every 5 minutes).
        idle = time.time() - idle_since
        time.sleep(poll if idle < 900 else min(60.0, poll * 4))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
