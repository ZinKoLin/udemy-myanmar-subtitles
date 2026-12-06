import io
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import wave
from http.server import ThreadingHTTPServer

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from nara_bridge import SpeechCache, handler_for


def wav_data():
    data = io.BytesIO()
    with wave.open(data, "wb") as out:
        out.setparams((1, 2, 24000, 0, "NONE", "not compressed"))
        out.writeframes(b"\0\0" * 2400)
    return data.getvalue()


class BridgeTests(unittest.TestCase):
    def test_cleanup_is_bounded_and_only_touches_its_audio_cache(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            sentinel = root / "account-settings.json"
            sentinel.write_text("keep")
            cache = SpeechCache(root, root / "audio", limit=100)
            for name in ("old", "older", "current"):
                (cache.root / (name + ".wav")).write_bytes(b"x" * 80)
            current = cache.root / "current.wav"
            cache.cleanup(keep=current)
            self.assertTrue(current.exists())
            self.assertEqual(sum(p.stat().st_size for p in cache.root.glob("*.wav")), 80)
            self.assertEqual(sentinel.read_text(), "keep")

    def test_cache_validation_and_reuse_without_model_loading(self):
        with tempfile.TemporaryDirectory() as folder:
            cache = SpeechCache(folder, folder)
            for text, voice in [("", "thazin"), ("hi", "../voice"), ("x" * 4001, "thazin")]:
                with self.assertRaises(ValueError):
                    cache.speak(text, voice)
            import hashlib
            key = hashlib.sha256("nara-mini-v1|thazin|hello".encode()).hexdigest()
            (Path(folder) / (key + ".wav")).write_bytes(wav_data())
            data, seconds = cache.speak("hello", "thazin")
            self.assertEqual(data, wav_data())
            self.assertEqual(seconds, 0.1)
            self.assertIsNone(cache.engine)

    def test_http_origin_host_payload_and_audio(self):
        class FakeCache:
            recap = Path(".")
            engine = None
            def speak(self, text, voice):
                return wav_data(), 0.1
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler_for(FakeCache(), 0))
        port = server.server_address[1]
        server.RequestHandlerClass = handler_for(FakeCache(), port)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            def send(origin, host=None, body=b'{"text":"hi","voice":"thazin"}', kind="application/json"):
                req = urllib.request.Request(f"http://127.0.0.1:{port}/synthesize", data=body,
                    headers={"Origin": origin, "Content-Type": kind, "Host": host or f"127.0.0.1:{port}"})
                return urllib.request.urlopen(req, timeout=2)
            for args, code in [(("https://evil.test",), 403), (("chrome-extension://test", "evil.test"), 403),
                               (("chrome-extension://test", None, b"invalid"), 400),
                               (("chrome-extension://test", None, b"text=hi", "application/x-www-form-urlencoded"), 415)]:
                with self.assertRaises(urllib.error.HTTPError) as error:
                    send(*args)
                self.assertEqual(error.exception.code, code)
            with send("chrome-extension://test") as response:
                self.assertEqual(response.read(), wav_data())
                self.assertEqual(response.headers["X-Nara-Duration"], "0.1")
        finally:
            server.shutdown(); server.server_close(); thread.join()


if __name__ == "__main__":
    unittest.main()
