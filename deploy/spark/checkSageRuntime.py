"""Bounded GPU and import check; does not open a service or contact a model API."""
import importlib.metadata
import json
import platform

import torch

report = {
    "architecture": platform.machine(),
    "python": platform.python_version(),
    "torch": torch.__version__,
    "cudaRuntime": torch.version.cuda,
    "gpu": torch.cuda.get_device_name(0),
    "computeCapability": torch.cuda.get_device_capability(0),
    "packages": {},
}
for package in ("torchaudio", "transformers", "stepaudio2-minicpmo", "onnxruntime", "flash-attn"):
    try:
        report["packages"][package] = importlib.metadata.version(package)
    except importlib.metadata.PackageNotFoundError:
        report["packages"][package] = None
matrix = torch.randn(32, 32, device="cuda", dtype=torch.bfloat16)
product = matrix @ matrix
torch.cuda.synchronize()
report["bf16MatmulFinite"] = bool(torch.isfinite(product).all())
print(json.dumps(report, ensure_ascii=False, indent=2))
