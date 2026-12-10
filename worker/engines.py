"""Speech and lip-sync back ends for the avatar render worker.

A render is: text -> speech (TTS) -> a talking video of the presenter's photo saying it (lip-sync) -> an MP4.
Each step is a small class so a different model can be dropped in without touching the worker loop:

  TTS        piper   Piper (open-source, CPU-friendly, many voices): `piper --model X.onnx --output_file out.wav`, text on stdin
             command any program you configure with TTS_CMD (XTTS, Kokoro, Coqui, a script of your own...)
             demo    no speech at all: a quiet tone sized to the text, so the pipeline can be tested without any model

  Lip-sync   command any program you configure with LIPSYNC_CMD (MuseTalk, LatentSync, SadTalker ... see README.md)
             demo    the still photo with the audio over it (no mouth movement): for testing the pipeline only

Nothing here ever goes through a shell: commands are split once and the placeholders are substituted into separate arguments,
so text from a script can never be run as a command.
"""
from __future__ import annotations

import glob
import json
import os
import re
import shlex
import subprocess
import tempfile
import time
from dataclasses import dataclass
from typing import Callable

CHARS_PER_SECOND = 14.0  # the same estimate the website uses to size a script


class RenderError(Exception):
    """A render failed. `retryable` = trying again might work (a busy GPU), as opposed to a bad input."""

    def __init__(self, message: str, retryable: bool = True):
        super().__init__(message)
        self.retryable = retryable


def run(cmd: list[str], *, timeout: int, input_text: str | None = None, cwd: str | None = None) -> subprocess.CompletedProcess:
    try:
        return subprocess.run(cmd, input=input_text, capture_output=True, text=True, timeout=timeout, cwd=cwd, check=True)
    except subprocess.TimeoutExpired as e:
        raise RenderError(f"{os.path.basename(cmd[0])} took longer than {timeout}s and was stopped", True) from e
    except subprocess.CalledProcessError as e:
        tail = (e.stderr or e.stdout or "").strip().splitlines()[-3:]
        raise RenderError(f"{os.path.basename(cmd[0])} failed: {' | '.join(tail)[:240]}", True) from e
    except FileNotFoundError as e:
        raise RenderError(f"{cmd[0]} is not installed on the worker", False) from e


def probe_duration(path: str) -> float:
    out = run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", path], timeout=60).stdout.strip()
    try:
        return float(out)
    except ValueError as e:
        raise RenderError(f"could not read the length of {os.path.basename(path)}", True) from e


def expand(template: str, **values: str) -> list[str]:
    """Splits a command template ONCE, then fills {placeholders} inside each argument (never re-splitting, never a shell)."""
    args = shlex.split(template)
    if not args:
        raise RenderError("an empty command is configured", False)
    return [re.sub(r"\{(\w+)\}", lambda m: values.get(m.group(1), m.group(0)), a) for a in args]


# ------------------------------------------------------------------ voices
@dataclass
class Voice:
    id: str
    label: str
    language: str
    gender: str

    def as_json(self) -> dict:
        return {"id": self.id, "label": self.label, "language": self.language, "gender": self.gender}


# ------------------------------------------------------------------ text to speech
class Tts:
    name = "tts"

    def voices(self) -> list[Voice]:
        raise NotImplementedError

    def speak(self, text: str, voice_id: str, language: str, out_wav: str) -> None:
        raise NotImplementedError


class PiperTts(Tts):
    """Piper voices live in a folder: one `<name>.onnx` plus `<name>.onnx.json` each. The voice id is the file name without `.onnx`."""

    name = "piper"

    def __init__(self, voices_dir: str, binary: str = "piper", default_by_language: dict[str, str] | None = None):
        self.dir = voices_dir
        self.binary = binary
        self.default_by_language = default_by_language or {}

    def voices(self) -> list[Voice]:
        out = []
        for model in sorted(glob.glob(os.path.join(self.dir, "*.onnx"))):
            vid = os.path.basename(model)[: -len(".onnx")]
            lang, label, gender = "", vid, "neutral"
            try:
                with open(model + ".json", encoding="utf-8") as f:
                    meta = json.load(f)
                lang = str(meta.get("language", {}).get("code", "") or "").lower()
                label = vid.replace("_", " ").replace("-", " ")
            except (OSError, ValueError):
                pass
            # Piper's model cards don't record gender; a name containing female/male is used if present, else it stays neutral.
            low = vid.lower()
            if "female" in low:
                gender = "female"
            elif "male" in low:
                gender = "male"
            out.append(Voice(vid, label, lang, gender))
        return out

    def _pick(self, voice_id: str, language: str) -> str:
        voices = self.voices()
        if not voices:
            raise RenderError("no Piper voices are installed on the worker", False)
        if voice_id and any(v.id == voice_id for v in voices):
            return voice_id
        short = (language or "en")[:2].lower()
        want = self.default_by_language.get(short)
        if want and any(v.id == want for v in voices):
            return want
        for v in voices:
            if v.language[:2] == short:
                return v.id
        return voices[0].id

    def speak(self, text: str, voice_id: str, language: str, out_wav: str) -> None:
        chosen = self._pick(voice_id, language)
        run([self.binary, "--model", os.path.join(self.dir, chosen + ".onnx"), "--output_file", out_wav], input_text=text, timeout=300)


class CommandTts(Tts):
    """TTS_CMD, e.g.  my-tts --voice {voice} --lang {language} --text-file {text_file} --out {out}   (all placeholders optional)."""

    name = "command"

    def __init__(self, template: str, voices: list[Voice]):
        self.template = template
        self._voices = voices

    def voices(self) -> list[Voice]:
        return self._voices

    def speak(self, text: str, voice_id: str, language: str, out_wav: str) -> None:
        with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
            f.write(text)
            path = f.name
        try:
            run(expand(self.template, voice=voice_id, language=language, text_file=path, out=out_wav), timeout=600)
        finally:
            os.unlink(path)
        if not os.path.exists(out_wav) or os.path.getsize(out_wav) == 0:
            raise RenderError("the speech command produced no audio", True)


class DemoTts(Tts):
    """No speech: a soft pulsing tone as long as the text would take to say. For testing the pipeline without a speech model."""

    name = "demo"

    def voices(self) -> list[Voice]:
        return [Voice("demo-female", "Demo voice (tone only)", "en", "female"), Voice("demo-male", "Demo voice low (tone only)", "en", "male")]

    def speak(self, text: str, voice_id: str, language: str, out_wav: str) -> None:
        seconds = max(1.0, len(text) / CHARS_PER_SECOND)
        freq = 140 if voice_id == "demo-male" else 220
        run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"sine=frequency={freq}:duration={seconds:.2f}:sample_rate=22050",
             "-af", "volume=0.15,tremolo=f=4:d=0.8", out_wav], timeout=120)


# ------------------------------------------------------------------ lip-sync
class LipSync:
    name = "lipsync"

    def render(self, image: str, audio: str, out_mp4: str, work_dir: str) -> None:
        raise NotImplementedError


class CommandLipSync(LipSync):
    """LIPSYNC_CMD with {image} {audio} {out} and/or {out_dir}. If the model chooses its own file name inside {out_dir}
    (SadTalker does), the newest .mp4 there is used."""

    name = "command"

    def __init__(self, template: str, timeout: int = 1800):
        self.template = template
        self.timeout = timeout

    def render(self, image: str, audio: str, out_mp4: str, work_dir: str) -> None:
        out_dir = os.path.join(work_dir, "lipsync_out")
        os.makedirs(out_dir, exist_ok=True)
        started = time.time()
        run(expand(self.template, image=image, audio=audio, out=out_mp4, out_dir=out_dir), timeout=self.timeout, cwd=work_dir)
        if os.path.exists(out_mp4) and os.path.getsize(out_mp4) > 0 and os.path.getmtime(out_mp4) >= started - 1:
            return
        found = [p for p in glob.glob(os.path.join(out_dir, "**", "*.mp4"), recursive=True) if os.path.getmtime(p) >= started - 1]
        if not found:
            raise RenderError("the lip-sync command produced no video", True)
        os.replace(max(found, key=os.path.getmtime), out_mp4)


class DemoLipSync(LipSync):
    """The still photo with the audio over it and a slow zoom. The mouth does NOT move: this only proves the pipeline works."""

    name = "demo"

    def render(self, image: str, audio: str, out_mp4: str, work_dir: str) -> None:
        run(["ffmpeg", "-y", "-loglevel", "error", "-loop", "1", "-i", image, "-i", audio, "-shortest",
             "-vf", "scale=512:512,zoompan=z='min(zoom+0.0004,1.08)':d=1:s=512x512:fps=25,format=yuv420p",
             "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", "-movflags", "+faststart", out_mp4], timeout=600)


# ------------------------------------------------------------------ choosing from the environment
def build_tts(env: dict[str, str]) -> Tts:
    kind = (env.get("TTS", "") or "").lower() or ("piper" if env.get("PIPER_VOICES_DIR") else "demo")
    if kind == "piper":
        d = env.get("PIPER_VOICES_DIR", "")
        if not d or not os.path.isdir(d):
            raise RenderError("TTS=piper needs PIPER_VOICES_DIR to be a folder of Piper voices (.onnx + .onnx.json)", False)
        return PiperTts(d, env.get("PIPER_BIN", "piper"), {k[len("PIPER_DEFAULT_"):].lower(): v for k, v in env.items() if k.startswith("PIPER_DEFAULT_")})
    if kind == "command":
        tpl = env.get("TTS_CMD", "")
        if not tpl:
            raise RenderError("TTS=command needs TTS_CMD", False)
        raw = env.get("TTS_VOICES", "")
        voices = []
        for item in [x for x in raw.split(",") if x.strip()]:
            parts = [p.strip() for p in item.split(":")]
            voices.append(Voice(parts[0], parts[0], parts[1] if len(parts) > 1 else "", parts[2] if len(parts) > 2 else "neutral"))
        return CommandTts(tpl, voices)
    if kind == "demo":
        return DemoTts()
    raise RenderError(f"unknown TTS '{kind}' (use piper, command or demo)", False)


def build_lipsync(env: dict[str, str]) -> LipSync:
    kind = (env.get("LIPSYNC", "") or "").lower() or ("command" if env.get("LIPSYNC_CMD") else "demo")
    if kind == "command":
        tpl = env.get("LIPSYNC_CMD", "")
        if not tpl:
            raise RenderError("LIPSYNC=command needs LIPSYNC_CMD", False)
        return CommandLipSync(tpl, int(env.get("LIPSYNC_TIMEOUT", "1800")))
    if kind == "demo":
        return DemoLipSync()
    raise RenderError(f"unknown LIPSYNC '{kind}' (use command or demo)", False)
