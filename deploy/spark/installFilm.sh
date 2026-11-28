#!/usr/bin/env bash
set -euo pipefail
umask 077
root=${AI_STAGE_NODE_ROOT:-/home/Developer/ai-stage}
version=24.22.3
archive="node-v$version-linux-arm64.tar.xz"
digest=6e51a2ada00f0011cc266f65d98922b403d7ad88f809ca2aa615a5fe1ce6e86c
mkdir -p "$root/tools/node24" "$root/tools/playwright1611" "$root/logs/web"
if ! test -f "$root/cache/$archive"; then
 curl -fL --retry 2 --connect-timeout 15 --max-time 180 "https://nodejs.org/dist/v$version/$archive" -o "$root/cache/$archive.part"
 echo "$digest  $root/cache/$archive.part" | sha256sum -c -
 mv "$root/cache/$archive.part" "$root/cache/$archive"
fi
echo "$digest  $root/cache/$archive" | sha256sum -c -
tar -xJf "$root/cache/$archive" -C "$root/tools/node24"
node="$root/tools/node24/node-v$version-linux-arm64/bin/node"
export PATH="$(dirname "$node"):$PATH"
runtime="$root/releases/web20261127/vendor/openfilm/packages/openfilm"
if ! "$node" -e 'const fs=require("node:fs"),p=require("node:path"),r=process.argv[1];try{const d=JSON.parse(fs.readFileSync(p.join(r,"package.json"))).dependencies;for(const[n,v]of Object.entries(d))if(JSON.parse(fs.readFileSync(p.join(r,"node_modules",n,"package.json"))).version!==v)process.exit(1)}catch{process.exit(1)}' "$runtime"; then
python3 - "$root" "$runtime" <<'PY'
import json,pathlib,sys
root,runtime=map(pathlib.Path,sys.argv[1:]);directory=root/'tools/filmDeps';directory.mkdir(exist_ok=True)
dependencies=json.loads((runtime/'package.json').read_text())['dependencies'];path=directory/'package.json'
if path.exists() and json.loads(path.read_text()).get('dependencies')!=dependencies:raise RuntimeError('Existing renderer dependency configuration differs')
if not path.exists():path.write_text(json.dumps({'name':'ai-stage-film-runtime','version':'1.0.0','private':True,'dependencies':dependencies}))
PY
npm install --prefix "$root/tools/filmDeps" --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org
python3 - "$root" "$runtime" <<'PY'
import json,pathlib,sys
root,runtime=map(pathlib.Path,sys.argv[1:]);dependencies=json.loads((runtime/'package.json').read_text())['dependencies']
for name,version in dependencies.items():
 source=root/'tools/filmDeps/node_modules'/name;target=runtime/'node_modules'/name
 if json.loads((source/'package.json').read_text())['version']!=version:raise RuntimeError('Unexpected render dependency version')
 if target.exists():
  if json.loads((target/'package.json').read_text())['version']!=version:raise RuntimeError('Installed render dependency differs')
 else:target.parent.mkdir(parents=True,exist_ok=True);target.symlink_to(source,target_is_directory=True)
PY
fi
export PLAYWRIGHT_BROWSERS_PATH="$root/tools/playwright1611"
export PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT=180000
"$node" --version
"$node" "$root/releases/web20261127/vendor/openfilm/packages/openfilm/node_modules/playwright-core/cli.js" install chromium --only-shell
echo 'Film runtime installed; actual rendering remains to be verified.'
