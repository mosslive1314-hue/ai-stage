"""Package the working source snapshot without runtime data or installed dependencies."""
from pathlib import Path
import argparse
import hashlib
import json
import os
import re
import subprocess
import zipfile

stageRoot = Path(__file__).resolve().parent.parent
arguments = argparse.ArgumentParser()
arguments.add_argument("--output", default="aiStageSource20261128.zip")
options = arguments.parse_args()
if Path(options.output).name != options.output or not options.output.endswith(".zip"):
    raise SystemExit("Output must be a ZIP filename within deliverables")
output = stageRoot / "deliverables" / options.output
if output.exists():
    raise SystemExit("Source archive already exists; retained without overwrite")
blockedDirectories = {".git", "node_modules", "private", "data", "logs", "cache", ".cache", ".venv", "venv", "__pycache__", "build", "dist", ".next"}
blockedSuffixes = {".pem", ".key", ".sqlite", ".db", ".exe", ".zip", ".gz", ".onnx", ".safetensors", ".pt", ".pth"}
files = {}

def admit(path):
    relative = path.relative_to(stageRoot)
    if path.is_symlink() or any(part in blockedDirectories for part in relative.parts):
        raise RuntimeError("Unexpected runtime path selected: " + relative.as_posix())
    if path.name.startswith(".env") or path.suffix.lower() in blockedSuffixes:
        raise RuntimeError("Unexpected sensitive/binary path selected: " + relative.as_posix())
    if not path.is_file():
        raise RuntimeError("Missing source file: " + relative.as_posix())
    files[relative.as_posix()] = path

def walk(directory):
    for current, directories, names in os.walk(stageRoot / directory):
        directories[:] = sorted(name for name in directories if name not in blockedDirectories and not (Path(current) / name).is_symlink())
        for name in sorted(names):
            path = Path(current) / name
            if path.relative_to(stageRoot).as_posix() in {"submission/sourcePackageEvidence.json", "submission/publicationEvidence.json"}:
                continue
            if path.is_symlink() or path.name.startswith(".env") or path.suffix.lower() in blockedSuffixes:
                continue
            admit(path)

review = subprocess.run(["pwsh", "-NoProfile", "-File", str(stageRoot / "scripts/packageReview.ps1"), "-ListOnly"], capture_output=True, text=True, check=True)
for name in json.loads(review.stdout):
    admit(stageRoot / name)
for directory in ["src", "scripts", "deploy", "submission", "vendor/Toonflow-app-master"]:
    walk(directory)
for name in ["LICENSE", "README.md", ".gitignore"]:
    if (stageRoot / name).exists():
        admit(stageRoot / name)

# Reject actual current credentials wherever they accidentally appear in selected files.
# Only error filenames are reported; never print credential values.
credentials = []
for name in ["experiments/remoteWorkbench/private/webProvision.json", "experiments/remoteWorkbench/private/reviewerProvision.json", "experiments/sessionHistory/data/connection.json", "experiments/sessionHistory/data/reasonerConnection.json", "experiments/sessionHistory/data/sageConnection.json"]:
    path = stageRoot / name
    if not path.exists():
        continue
    def collect(value):
        if isinstance(value, dict):
            for key, item in value.items():
                if key.lower() in {"password", "token", "callbacktoken"} and isinstance(item, str) and len(item) >= 8:
                    credentials.append(item.encode())
                else:
                    collect(item)
        elif isinstance(value, list):
            for item in value:
                collect(item)
    collect(json.loads(path.read_text(encoding="utf-8-sig")))

manifest = []
for name, path in sorted(files.items()):
    content = path.read_bytes()
    if any(secret in content for secret in credentials) or re.search(rb"-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----", content):
        raise RuntimeError("Credential detected in selected file: " + name)
    manifest.append({"path": name, "bytes": len(content), "sha256": hashlib.sha256(content).hexdigest()})
manifestBytes = json.dumps({"format": "aiStageSource.v1", "date": "2026-11-28", "fullEditorSourceIncluded": True, "thirdPartySources": "submission/dependencyPins.json and scripts/fetchSources.ps1", "freshMachineReproductionVerified": False, "files": manifest}, ensure_ascii=False, indent=2).encode("utf-8")
output.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(output, "x", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
    for name, path in sorted(files.items()):
        archive.write(path, name)
    archive.writestr("sourceManifest.json", manifestBytes)
with zipfile.ZipFile(output) as archive:
    if archive.testzip() is not None:
        raise RuntimeError("Source archive CRC verification failed")
    for entry in manifest:
        if hashlib.sha256(archive.read(entry["path"])).hexdigest() != entry["sha256"]:
            raise RuntimeError("Source archive hash verification failed: " + entry["path"])
evidence = {"date": "2026-11-28", "archive": output.name, "bytes": output.stat().st_size, "sha256": hashlib.sha256(output.read_bytes()).hexdigest(), "sourceFiles": len(manifest), "uncompressedBytes": sum(item["bytes"] for item in manifest), "crcAndAllFileHashesVerified": True, "runtimeDataAndDependenciesExcluded": True, "currentLocalCredentialsScanned": True, "freshMachineReproductionVerified": False}
(stageRoot / "submission/sourcePackageEvidence.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
print(json.dumps(evidence))
