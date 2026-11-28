"""Install a public demo entry without changing accounts, projects or API auth."""
import json
import os
from pathlib import Path
import sys

release = Path(sys.argv[1]).resolve()
data = Path(sys.argv[2]).resolve()
web = release / "web"
account = json.loads((data / "private/reviewerProvision.json").read_text())
if account.get("userName") != "stageReviewer" or not isinstance(account.get("password"), str):
    raise RuntimeError("Only the isolated demo account may be published")
index = web / "index.html"
workbench = web / "workbench.html"
original = index.read_text()
if 'data-ai-stage-experience="1"' not in original:
    if 'id="app"' not in original:
        raise RuntimeError("Unrecognized workbench entry; refusing to replace it")
    # Keep the original SPA, with its exact hashed assets, for personal and demo login.
    target = web / "workbench.html.next"
    target.write_text(original)
    os.replace(target, workbench)
if not workbench.exists():
    raise RuntimeError("Original workbench is missing")
template = (release / "experienceEntry.html").read_text()
encoded = json.dumps({"userName": account["userName"], "password": account["password"]}).replace("<", "\\u003c")
target = web / "index.html.next"
target.write_text(template.replace("__AI_STAGE_EXPERIENCE_ACCOUNT__", encoded))
os.replace(target, index)
print(json.dumps({"installed": True, "entry": "/", "workbench": "/workbench.html", "sharedDemo": True}))
