"""Tests for the render worker. They run the real worker code against a fake copy of the website's worker API (a tiny local HTTP
server), using the demo back ends and ffmpeg, so they need ffmpeg but no GPU and no models.   python3 -m unittest -v test_worker
"""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlparse, parse_qs

import avatar_worker as w
import engines as e

TOKEN = "sa_avw_" + "0" * 48


def make_png(path: str) -> None:
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=0x336699:s=320x400", "-frames:v", "1", path], check=True)


class FakeApp(BaseHTTPRequestHandler):
    state: dict = {}

    def log_message(self, *a):  # quiet
        pass

    def _send(self, code: int, body: bytes = b"", ctype: str = "application/json"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _auth(self) -> bool:
        if self.headers.get("Authorization") != f"Bearer {TOKEN}":
            self._send(401, b'{"error":"Unauthorised"}')
            return False
        return True

    def do_POST(self):
        st = FakeApp.state
        if not self._auth():
            return
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n)
        path = urlparse(self.path).path
        if path == "/api/avatar-worker/claim":
            st["claim_info"] = json.loads(body or b"{}")
            job = st["queue"].pop(0) if st["queue"] else None
            return self._send(200, json.dumps({"job": job}).encode()) if job else self._send(204)
        m = path.split("/")
        if len(m) == 6 and m[3] == "jobs":
            kind = m[5]
            data = json.loads(body or b"{}")
            st.setdefault(kind, []).append(data)
            return self._send(200, b'{"ok":true}')
        self._send(404)

    def do_GET(self):
        if not self._auth():
            return
        if self.path.endswith("/photo"):
            return self._send(200, open(FakeApp.state["photo"], "rb").read(), "image/png")
        self._send(404)

    def do_PUT(self):
        if not self._auth():
            return
        n = int(self.headers.get("Content-Length") or 0)
        data = self.rfile.read(n)
        idx = int(parse_qs(urlparse(self.path).query)["part"][0])
        FakeApp.state.setdefault("parts", {})[idx] = data
        self._send(200, b'{"ok":true}')


class WorkerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        cls.photo = os.path.join(cls.tmp, "p.png")
        make_png(cls.photo)
        cls.server = HTTPServer(("127.0.0.1", 0), FakeApp)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        FakeApp.state = {"queue": [], "photo": self.photo}
        self.api = w.Api(f"http://127.0.0.1:{self.port}", TOKEN, timeout=20)

    def job(self, scenes, **kw):
        return {"id": "job1", "kind": "session", "scenes": scenes, "voice": "", "language": "en", "photo_path": "/api/avatar-worker/jobs/job1/photo", **kw}

    # ---- safety of the command templates
    def test_template_never_reaches_a_shell(self):
        args = e.expand("tool --text {text} --out {out}", text="hello; rm -rf / $(whoami) `id`", out="/tmp/o.wav")
        self.assertEqual(args, ["tool", "--text", "hello; rm -rf / $(whoami) `id`", "--out", "/tmp/o.wav"])

    def test_template_values_are_not_resplit(self):
        self.assertEqual(e.expand("a {x} b", x="1 2 3"), ["a", "1 2 3", "b"])

    def test_missing_program_is_not_retryable(self):
        with self.assertRaises(e.RenderError) as c:
            e.run(["definitely-not-installed-xyz"], timeout=5)
        self.assertFalse(c.exception.retryable)

    # ---- a whole render
    def test_full_render_with_demo_engines(self):
        tts, ls = e.DemoTts(), e.DemoLipSync()
        scenes = [{"title": "One", "text": "Welcome to the course. This is the first scene."}, {"title": "Two", "text": "And here is the second scene, a little longer than the first one."}]
        ok = w.process_job(self.api, self.job(scenes), tts, ls, size=256, tmp_root=self.tmp)
        self.assertTrue(ok)
        st = FakeApp.state
        self.assertIn("complete", st)
        done = st["complete"][0]
        self.assertEqual(len(done["scenes"]), 2)
        self.assertEqual(done["scenes"][0]["start"], 0)
        self.assertAlmostEqual(done["scenes"][0]["end"], done["scenes"][1]["start"], places=1)
        self.assertLessEqual(done["scenes"][1]["end"], done["duration_seconds"] + 0.5)
        self.assertGreater(done["duration_seconds"], 4)
        video = b"".join(st["parts"][i] for i in sorted(st["parts"]))
        self.assertEqual(len(video), done["bytes"])
        self.assertEqual(video[4:8], b"ftyp")  # an MP4, with its header first (the website checks this)
        out = os.path.join(self.tmp, "check.mp4")
        open(out, "wb").write(video)
        probe = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height", "-of", "json", out], capture_output=True, text=True, check=True)
        streams = json.loads(probe.stdout)["streams"]
        self.assertEqual({s["codec_type"] for s in streams}, {"video", "audio"})
        self.assertTrue(any(s.get("width") == 256 for s in streams))
        self.assertTrue(st["progress"])  # it reported progress as it went
        self.assertEqual(max(p["progress"] for p in st["progress"]) >= 90, True)

    def test_empty_scene_fails_without_retry(self):
        ok = w.process_job(self.api, self.job([{"title": "x", "text": "   "}]), e.DemoTts(), e.DemoLipSync(), size=128, tmp_root=self.tmp)
        self.assertFalse(ok)
        f = FakeApp.state["fail"][0]
        self.assertFalse(f["retryable"])
        self.assertIn("scene 1", f["error"])

    def test_engine_failure_is_reported_as_retryable(self):
        class Broken(e.LipSync):
            name = "broken"

            def render(self, image, audio, out_mp4, work_dir):
                raise e.RenderError("GPU out of memory", True)

        ok = w.process_job(self.api, self.job([{"title": "x", "text": "Hello there."}]), e.DemoTts(), Broken(), size=128, tmp_root=self.tmp)
        self.assertFalse(ok)
        self.assertTrue(FakeApp.state["fail"][0]["retryable"])
        self.assertNotIn("parts", FakeApp.state)

    def test_work_folder_is_cleaned_up(self):
        before = set(os.listdir(self.tmp))
        w.process_job(self.api, self.job([{"title": "x", "text": "Short one."}]), e.DemoTts(), e.DemoLipSync(), size=128, tmp_root=self.tmp)
        leftovers = [d for d in set(os.listdir(self.tmp)) - before if d.startswith("avatar_")]
        self.assertEqual(leftovers, [])

    # ---- the upload
    def test_upload_is_cut_into_4mib_pieces(self):
        big = os.path.join(self.tmp, "big.bin")
        with open(big, "wb") as f:
            f.write(os.urandom(9 * 1024 * 1024))
        n = w.upload_video(self.api, "job1", big, lambda *_: None)
        parts = FakeApp.state["parts"]
        self.assertEqual(n, 9 * 1024 * 1024)
        self.assertEqual([len(parts[i]) for i in sorted(parts)], [4 * 1024 * 1024, 4 * 1024 * 1024, 1024 * 1024])
        self.assertEqual(b"".join(parts[i] for i in sorted(parts)), open(big, "rb").read())

    # ---- the pluggable back ends
    def test_command_lipsync_picks_up_a_model_chosen_file_name(self):
        # like SadTalker, the "model" writes its own file name inside {out_dir}
        ls = e.CommandLipSync("ffmpeg -y -loglevel error -loop 1 -i {image} -i {audio} -shortest -t 2 {out_dir}/result_2026.mp4")
        wav = os.path.join(self.tmp, "a.wav")
        e.DemoTts().speak("Hello there, this is a test.", "demo-female", "en", wav)
        out = os.path.join(self.tmp, "o.mp4")
        ls.render(self.photo, wav, out, self.tmp)
        self.assertGreater(os.path.getsize(out), 1000)

    def test_command_lipsync_with_no_output_fails(self):
        ls = e.CommandLipSync("true")
        with self.assertRaises(e.RenderError):
            ls.render(self.photo, self.photo, os.path.join(self.tmp, "none.mp4"), self.tmp)

    def test_command_tts_gets_the_text_in_a_file_not_the_shell(self):
        # the "speech program" just copies the text file's size into the tone length; text with shell characters must be harmless
        tts = e.CommandTts("ffmpeg -y -loglevel error -f lavfi -i sine=frequency=300:duration=1 {out}", [e.Voice("v1", "V1", "en", "female")])
        out = os.path.join(self.tmp, "t.wav")
        tts.speak("hi; touch /tmp/pwned_by_script $(id)", "v1", "en", out)
        self.assertGreater(os.path.getsize(out), 100)
        self.assertFalse(os.path.exists("/tmp/pwned_by_script"))

    def test_piper_voice_discovery_and_choice(self):
        d = os.path.join(self.tmp, "voices")
        os.makedirs(d, exist_ok=True)
        for name, lang in [("en_GB-female-amy", "en_GB"), ("fr_FR-male-tom", "fr_FR")]:
            open(os.path.join(d, name + ".onnx"), "wb").write(b"x")
            json.dump({"language": {"code": lang}}, open(os.path.join(d, name + ".onnx.json"), "w"))
        p = e.PiperTts(d)
        vs = {v.id: v for v in p.voices()}
        self.assertEqual(vs["en_GB-female-amy"].gender, "female")
        self.assertEqual(vs["fr_FR-male-tom"].gender, "male")
        self.assertEqual(p._pick("", "fr"), "fr_FR-male-tom")  # the academy's language picks a voice when none is chosen
        self.assertEqual(p._pick("en_GB-female-amy", "fr"), "en_GB-female-amy")  # a chosen voice wins
        self.assertEqual(p._pick("deleted-voice", "en"), "en_GB-female-amy")  # a voice that is gone falls back

    def test_build_from_environment(self):
        self.assertEqual(e.build_tts({}).name, "demo")
        self.assertEqual(e.build_lipsync({}).name, "demo")
        self.assertEqual(e.build_lipsync({"LIPSYNC_CMD": "x {image}"}).name, "command")
        with self.assertRaises(e.RenderError):
            e.build_tts({"TTS": "piper"})
        with self.assertRaises(e.RenderError):
            e.build_tts({"TTS": "nonsense"})

    # ---- the API client
    def test_claim_sends_the_voices_and_returns_none_when_idle(self):
        self.assertIsNone(self.api.claim({"worker": "t", "voices": [{"id": "a"}]}))
        self.assertEqual(FakeApp.state["claim_info"]["worker"], "t")

    def test_wrong_token_is_an_auth_error(self):
        bad = w.Api(f"http://127.0.0.1:{self.port}", "wrong")
        with self.assertRaises(w.AuthError):
            bad.claim({})


if __name__ == "__main__":
    unittest.main()
