"""Verify the downloaded Sage inference snapshot, excluding training state."""
import argparse
import hashlib
import json
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("directory", type=Path)
parser.add_argument("--sizes-only", action="store_true")
arguments = parser.parse_args()
root = arguments.directory.resolve(strict=True)
manifest = json.loads((root / "archive_manifest.json").read_text())["files"]
missing, invalid, checked, expected_bytes, present_bytes = [], [], 0, 0, 0
for name, metadata in manifest.items():
    if name.startswith("resume/"):
        continue
    expected_bytes += metadata["size"]
    path = (root / name).resolve()
    if not path.is_relative_to(root):
        raise ValueError("Manifest path leaves model directory")
    if not path.is_file():
        missing.append(name)
        continue
    present_bytes += path.stat().st_size
    if path.stat().st_size != metadata["size"]:
        invalid.append(name)
        continue
    if not arguments.sizes_only:
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != metadata["sha256"]:
                invalid.append(name)
                continue
    checked += 1
print(json.dumps({
    "mode": "sizes" if arguments.sizes_only else "sha256",
    "checkedFiles": checked,
    "expectedBytes": expected_bytes,
    "presentCompleteBytes": present_bytes,
    "missing": missing,
    "invalid": invalid,
    "complete": not missing and not invalid,
}, ensure_ascii=False, indent=2))
raise SystemExit(1 if missing or invalid else 0)
