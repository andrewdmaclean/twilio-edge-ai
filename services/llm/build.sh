#!/usr/bin/env bash
# Assemble the twilio-llm Service: Granite-4.0-350M (20 MB protected pieces at /models/granite-4.0-350m/NN.bin) and
# the llama.cpp Linux bundle as PROTECTED assets, the playground as public assets, and the Functions with the app
# bundled into llm.private.js. Other models are added after deploying, one at a time (model.sh add <id>).
# Keeps OUT/.env (secrets) and OUT/.twiliodeployinfo (which Service to update). Usage: build.sh OUT_DIR
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=$(mkdir -p "$1" && cd "$1" && pwd); HERE=services/llm # absolute, so the Functions copy below works for any OUT_DIR
MODEL=$(node services/llm/model.cjs fetch granite-4.0-350m | tail -1) # downloads it once (pinned, checksum-checked)
[ -f hf/llamacpp-bundle/llama-server.gz ] || { echo "Missing hf/llamacpp-bundle (scripts/build-llamacpp-bundle.sh)"; exit 1; }
[ -f hf/llamacpp-bundle/LICENSE-llama.cpp.txt ] || { echo "Missing hf/llamacpp-bundle/LICENSE-llama.cpp.txt (re-run scripts/build-llamacpp-bundle.sh)"; exit 1; }
SDK=hf/twilio-sync-4.0.1
if [ ! -f "$SDK/builds/twilio-sync.min.js" ]; then # the Sync browser SDK (BSD-3), for the playground's live inspector
  TMP=$(mktemp -d); (cd "$TMP" && npm pack twilio-sync@4.0.1 --silent >/dev/null && tar xzf twilio-sync-4.0.1.tgz); mkdir -p "$SDK"; cp -R "$TMP/package/." "$SDK/"; rm -rf "$TMP"
fi
mkdir -p "$OUT"; rm -rf "$OUT/assets" "$OUT/functions"; mkdir -p "$OUT/assets" "$OUT/functions"
mkdir -p "$OUT/assets/models/granite-4.0-350m"
split -b 20000000 -d -a 2 "$MODEL" "$OUT/assets/models/granite-4.0-350m/"
for f in "$OUT"/assets/models/granite-4.0-350m/??; do mv "$f" "$f.protected.bin"; done
for f in hf/llamacpp-bundle/*.gz; do cp "$f" "$OUT/assets/llama-$(basename "$f").protected.bin"; done
node -e '
const fs=require("fs"),{manifestFor}=require("./services/llm/model.cjs"),d=process.argv[1]+"/assets";
const paths=fs.readdirSync(d,{recursive:true}).filter(f=>f.includes(".protected.")).map(f=>"/"+f.replace(".protected",""));
fs.writeFileSync(d+"/manifest.private.json",JSON.stringify(manifestFor(paths)));' "$OUT"
for f in playground.html playground.js playground.css; do cp $HERE/assets/$f "$OUT/assets/$f"; done
cp "$HERE/assets/playground.html" "$OUT/assets/systemone.html"
cp "$SDK/builds/twilio-sync.min.js" "$OUT/assets/twilio-sync.min.js"; cp "$SDK/LICENSE" "$OUT/assets/twilio-sync-LICENSE.txt"
# The third-party software the Service runs, with its licenses (the models' licenses are in lib/models.cjs: all Apache-2.0).
{ echo "Third-party software in this Service"; echo; echo "== llama.cpp (llama-server and its libraries), MIT"; echo
  cat hf/llamacpp-bundle/LICENSE-llama.cpp.txt; echo; echo "== libgomp"; echo; cat hf/llamacpp-bundle/NOTICE-libgomp.txt
  echo; echo "== Twilio Sync JavaScript SDK, BSD-3-Clause: see twilio-sync-LICENSE.txt"; } > "$OUT/assets/third-party-licenses.txt"
echo 'window.PLAYGROUND = {};' > "$OUT/assets/playground-config.js" # hosted: the inspector reads Sync
cat > "$OUT/assets/index.html" <<'HTML'
<!doctype html><meta charset="utf-8"><title>Twilio Edge AI</title><meta http-equiv="refresh" content="0; url=/playground.html"><a href="/playground.html">Open the playground</a>
HTML
(cd $HERE/functions && find . -name '*.js' | while read -r f; do mkdir -p "$OUT/functions/$(dirname "$f")"; cp "$f" "$OUT/functions/$f"; done)
node runtime/twilio/bundle.cjs $HERE/lib/entry.cjs "$OUT/functions/llm.private.js" > /dev/null
cp runtime/twilio/loader.cjs "$OUT/functions/loader.private.js"
cat > "$OUT/package.json" <<'JSON'
{ "name": "twilio-llm", "private": true, "dependencies": { "@twilio/runtime-handler": "2.1.2" } }
JSON
echo "built $OUT: $(du -sh "$OUT/assets" | cut -f1) of assets, $(find "$OUT/functions" -name '*.js' | wc -l | tr -d ' ') Functions"
