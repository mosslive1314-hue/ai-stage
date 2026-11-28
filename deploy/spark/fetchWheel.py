"""Fetch an official ARM64 wheel in bounded ranges and verify its index hash."""
import concurrent.futures
import hashlib
import html
import os
from pathlib import Path
import re
import sys
import time
import urllib.parse
import urllib.request

package, version, destination = sys.argv[1:]
index = f"https://download.pytorch.org/whl/cu128/{package}/"
document = urllib.request.urlopen(index, timeout=30).read().decode()
candidates = []
for target in re.findall(r'href="([^"]+)"', document):
    target = html.unescape(target)
    name = urllib.parse.unquote(urllib.parse.urlsplit(target).path.rsplit("/", 1)[-1])
    if name.startswith(f"{package}-{version}-") or name.startswith(f"{package}-{version}+cu128-"):
        if "cp312-cp312" in name and name.endswith("aarch64.whl"):
            candidates.append((name, urllib.parse.urljoin(index, target)))
if len(candidates) != 1:
    raise RuntimeError(f"Expected one official wheel, found {len(candidates)}")
name, link = candidates[0]
expected = urllib.parse.parse_qs(urllib.parse.urlsplit(link).fragment)["sha256"][0]
url = urllib.parse.urldefrag(link)[0]
directory = Path(destination)
directory.mkdir(parents=True, exist_ok=True)
output, temporary = directory / name, directory / (name + ".part")
if output.exists() and hashlib.file_digest(output.open("rb"), "sha256").hexdigest() == expected:
    print(f"Already verified: {name}", flush=True)
    raise SystemExit(0)
probe = urllib.request.urlopen(urllib.request.Request(url, headers={"Range": "bytes=0-0"}), timeout=30)
total = int(probe.headers["Content-Range"].rsplit("/", 1)[1])
probe.close()
with temporary.open("wb") as handle:
    handle.truncate(total)
chunk_size = 8 * 1024 * 1024

def fetch(start):
    end = min(total - 1, start + chunk_size - 1)
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
            with urllib.request.urlopen(request, timeout=40) as response:
                if response.status != 206 or response.headers["Content-Range"] != f"bytes {start}-{end}/{total}":
                    raise RuntimeError("Server returned an unexpected range")
                data = response.read(end - start + 2)
            if len(data) != end - start + 1:
                raise RuntimeError("Incomplete wheel range")
            with temporary.open("r+b") as handle:
                handle.seek(start)
                handle.write(data)
            return len(data)
        except Exception:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)

received = 0
with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    futures = [pool.submit(fetch, start) for start in range(0, total, chunk_size)]
    for count, future in enumerate(concurrent.futures.as_completed(futures), 1):
        received += future.result()
        if count % 8 == 0 or received == total:
            print(f"{name}: {received}/{total} bytes", flush=True)
with temporary.open("rb") as handle:
    actual = hashlib.file_digest(handle, "sha256").hexdigest()
if actual != expected:
    raise RuntimeError("Official wheel SHA256 mismatch")
os.replace(temporary, output)
print(f"Verified {name}: {actual}", flush=True)
