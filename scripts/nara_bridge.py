"""Loopback-only Nara speech helper. Reuses the existing recap model; never downloads it."""
from __future__ import annotations

import argparse
import gc
import hashlib
import importlib.util
import io
import json
import os
import re
from pathlib import Path
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.dont_write_bytecode = True  # Reuse the recap project without writing into it.

VOICES = ("shoon", "thazin", "ko-banyar", "htet-myat")
PORT = 8766
SPEECH_REVISION = 'letter-names-v2'
LETTER_ALIASES = {'အက်စ်': 'S', 'အက်ဖ်': 'F', 'အိတ်ချ်': 'H', 'အယ်လ်': 'L', 'အိတ်စ်': 'X', 'အမ်': 'M', 'အန်': 'N', 'ဗီ': 'V', 'ကျူ': 'Q'}
LETTER_PATTERN = re.compile(
    r'(?<![A-Za-z0-9_\u1000-\u109f])(' + '|'.join(re.escape(x) for x in sorted(LETTER_ALIASES, key=len, reverse=True)) +
    r')(?=$|[^\w\u1000-\u109f]|မှာ|ကို|နဲ့|တွင်|တို့|ဟာ|ရဲ့|တွေ|က|သည်|မှ|ပါ)'
)


def prepare_speech(text):
    # Nara's Burmese G2P silently drops e.g. အက်စ်, အက်ဖ်, အယ်လ်.
    # Isolated English letter names use its supported English phoneme frontend.
    return LETTER_PATTERN.sub(lambda match: LETTER_ALIASES[match.group(1)], text)


class SpeechCache:
    def __init__(self, recap_root, cache_root, limit=64 * 1024 * 1024):
        self.recap = Path(recap_root).resolve()
        self.root = Path(cache_root).resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.work = self.root / "work"
        self.work.mkdir(exist_ok=True)
        self.limit = limit
        self.lock = threading.Lock()
        self.engine = None
        self.last_used = time.monotonic()
        self.cleanup()

    def cleanup(self, keep=None):
        files = sorted(self.root.glob("*.wav"), key=lambda p: p.stat().st_mtime)
        total = sum(p.stat().st_size for p in files)
        for p in files:
            if p == keep:
                continue
            if total <= self.limit and time.time() - p.stat().st_mtime < 14 * 86400:
                continue
            size = p.stat().st_size
            p.unlink(missing_ok=True)
            total -= size

    def _engine(self):
        if self.engine is None:
            model = self.recap / "models" / "nara-mini-v1"
            if not (model / "synthesize.py").is_file():
                raise RuntimeError("Nara model not found in the selected recap project.")
            os.environ.setdefault("HF_HUB_OFFLINE", "1")
            app = self.recap / "app"
            sys.path.insert(0, str(app))
            spec = importlib.util.spec_from_file_location("recap_nara_core", app / "core.py")
            module = importlib.util.module_from_spec(spec)
            sys.modules[spec.name] = module
            spec.loader.exec_module(module)
            self.engine = module.NaraTTSEngine(
                ffmpeg=str(self.recap / "ffmpeg" / "ffmpeg.exe"),
                work_dir=self.work, model_dir=model,
            )
            self.engine.threads = 2
        return self.engine

    def speak(self, text, voice):
        if not isinstance(text, str) or not text.strip() or len(text) > 4000:
            raise ValueError("Speech text must contain 1–4000 characters.")
        if voice not in VOICES:
            raise ValueError("Unknown Nara voice.")
        text = prepare_speech(text)
        key = hashlib.sha256(("nara-mini-v1|" + voice + "|" + text).encode()).hexdigest()
        dest = self.root / (key + ".wav")
        with self.lock:
            self.last_used = time.monotonic()
            if not dest.is_file():
                engine = self._engine()
                # Keep only one ONNX voice in memory, even after changing voices.
                if voice not in engine._voices:
                    engine._voices.clear()
                    gc.collect()
                made = Path(engine.generate_channel99_voice(text, "nara:" + voice)).resolve()
                if made.parent != self.work:
                    raise RuntimeError("Unexpected Nara output location.")
                made.replace(dest)
            data = dest.read_bytes()
            if len(data) > 4 * 1024 * 1024:
                dest.unlink(missing_ok=True)
                raise ValueError("Speech clip is too long. Use shorter subtitle fragments.")
            with wave.open(io.BytesIO(data)) as wav:
                seconds = wav.getnframes() / wav.getframerate()
            os.utime(dest, None)
            self.cleanup(keep=dest)
            self.last_used = time.monotonic()
            return data, seconds

    def release_idle(self):
        with self.lock:
            if self.engine is not None and time.monotonic() - self.last_used > 120:
                self.engine = None
                gc.collect()


def handler_for(cache, port=PORT):
    slots = threading.BoundedSemaphore(4)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass  # Subtitle text and account details never enter logs.

        def allowed(self):
            origin = self.headers.get("Origin", "")
            return self.headers.get("Host") == f"127.0.0.1:{port}" and (
                not origin or origin.startswith("chrome-extension://")
            )

        def respond(self, code, data, kind="application/json", seconds=None):
            if not isinstance(data, bytes):
                data = json.dumps(data, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            origin = self.headers.get("Origin", "")
            if origin.startswith("chrome-extension://"):
                self.send_header("Access-Control-Allow-Origin", origin)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Expose-Headers", "X-Nara-Duration")
            if seconds is not None:
                self.send_header("X-Nara-Duration", str(seconds))
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def do_OPTIONS(self):
            self.respond(204 if self.allowed() else 403, b"")

        def do_GET(self):
            if not self.allowed():
                return self.respond(403, {"error": "Origin or host not allowed."})
            if self.path != "/health":
                return self.respond(404, {"error": "Not found."})
            present = (cache.recap / "models/nara-mini-v1/synthesize.py").is_file()
            self.respond(200, {"ok": present, "service": "udemy-nara", "voices": VOICES, "loaded": cache.engine is not None, "speech_revision": SPEECH_REVISION})

        def do_POST(self):
            if not self.allowed():
                return self.respond(403, {"error": "Origin or host not allowed."})
            if self.path != "/synthesize":
                return self.respond(404, {"error": "Not found."})
            if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
                return self.respond(415, {"error": "JSON required."})
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= 30000:
                    raise ValueError("Invalid request size.")
                body = json.loads(self.rfile.read(length))
                if not isinstance(body, dict):
                    raise ValueError("JSON object required.")
            except (ValueError, TypeError):
                return self.respond(400, {"error": "Invalid speech request."})
            if not slots.acquire(blocking=False):
                return self.respond(429, {"error": "Nara is busy. Try again shortly."})
            try:
                data, seconds = cache.speak(body.get("text"), body.get("voice"))
                self.respond(200, data, "audio/wav", seconds)
            except ValueError as exc:
                self.respond(400, {"error": str(exc)})
            except Exception as exc:
                # Return the failure type, without text, local paths or config values.
                self.respond(503, {"error": "Nara synthesis failed: " + type(exc).__name__})
            finally:
                slots.release()

    return Handler


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--recap-root", required=True)
    parser.add_argument("--cache-dir", default=str(Path(__file__).resolve().parent.parent / ".nara-cache"))
    args = parser.parse_args()
    cache = SpeechCache(args.recap_root, args.cache_dir)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), handler_for(cache))
    server.daemon_threads = True

    def release_idle():
        while True:
            time.sleep(30)
            cache.release_idle()

    threading.Thread(target=release_idle, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
