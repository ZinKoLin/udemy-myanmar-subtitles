"""Download the Nara Mini v1 ONNX model from its Hugging Face source."""
import argparse
from pathlib import Path

ALLOW = ["onnx/*", "frontend/*", "synthesize.py", "LICENSE", "NOTICE", "README.md",
         "inference_config.json", "requirements.txt", "SHA256SUMS"]

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--target", required=True, type=Path)
    target = parser.parse_args().target.resolve()
    marker = target / "inference_config.json"
    if marker.is_file() and (target / "synthesize.py").is_file() and any(target.glob("onnx/*/encoder.onnx")):
        print(f"Nara Mini already installed at {target}")
        return
    from huggingface_hub import snapshot_download
    target.mkdir(parents=True, exist_ok=True)
    print("Downloading Nara Mini v1 from YeeNyunn/nara-mini-v1 (Apache-2.0)...", flush=True)
    snapshot_download(repo_id="YeeNyunn/nara-mini-v1", local_dir=str(target), allow_patterns=ALLOW)
    if not marker.is_file() or not (target / "synthesize.py").is_file():
        raise RuntimeError("Nara model download incomplete; run Setup-Nara.bat again")
    print("Nara Mini model installed")

if __name__ == "__main__":
    main()
