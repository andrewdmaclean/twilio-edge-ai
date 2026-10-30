#!/usr/bin/env bash
# Assemble the Phone Arcade Service: model + command/TWILL/designer adapters + llama.cpp as PROTECTED assets, the big-screen
# display as public assets, and the Functions (sms, twill, warm, sync-token). Keeps OUT/.env and deploy info.
# Usage: build.sh OUT_DIR PHONE_NUMBER
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=$1; PHONE=$2; HERE=services/arcade
SDK=/private/tmp/claude-501/-Users-andrewmaclean-GitHub-twilio-llm/b9258595-a799-46f9-ba95-195cd288cd7c/scratchpad/sync-sdk/package
mkdir -p "$OUT"; rm -rf "$OUT/assets" "$OUT/functions"; mkdir -p "$OUT/assets/ui" "$OUT/functions"
split -b 20000000 -d -a 2 hf/shortlist/granite-4.0-350m-Q4_K_M.gguf "$OUT/assets/model-"
for f in "$OUT"/assets/model-??; do mv "$f" "$f.protected.bin"; done
cp hf/game-training-v3/selected.gguf "$OUT/assets/commands.protected.bin"
cp hf/twill-training-v5/selected.gguf "$OUT/assets/twill.protected.bin"
cp hf/puzzle-training-v5.1/selected.gguf "$OUT/assets/designer.protected.bin"
for f in hf/llamacpp-bundle/*.gz; do cp "$f" "$OUT/assets/llama-$(basename "$f").protected.bin"; done
node -e '
const fs=require("fs"),d=process.argv[1]+"/assets",names=fs.readdirSync(d).filter(f=>f.includes(".protected.")).map(f=>f.replace(".protected",""));
fs.writeFileSync(d+"/manifest.private.json",JSON.stringify({model:names.filter(n=>n.startsWith("model-")).sort(),bundle:names.filter(n=>n.startsWith("llama-"))}));' "$OUT"
# Display: the same UI as the preview, plus the Sync SDK (BSD-3, license shipped alongside) and the bridge.
for f in style.css state.js app.js playback.js; do cp assets/ui/$f "$OUT/assets/ui/$f"; done
cp "$SDK/builds/twilio-sync.min.js" "$OUT/assets/ui/twilio-sync.min.js"
cp "$SDK/LICENSE" "$OUT/assets/ui/twilio-sync-LICENSE.txt"
cp $HERE/assets/ui/sync-bridge.js "$OUT/assets/ui/sync-bridge.js"
cat > "$OUT/assets/ui/config.js" <<JS
// Public display settings only. Never put credentials here.
window.PHONE_ARCADE_CONFIG = { phoneNumber: '$PHONE', roomCode: null, eventsUrl: null, syncTokenUrl: '/sync-token', rooms: { tanks: 'tanks-main', machine: 'machine-main' }, events: 'arcade-events', contact: 'call' };
JS
node -e '
const fs=require("fs");let h=fs.readFileSync("assets/index.html","utf8");
h=h.replace("<script src=\"/ui/preview.js\" defer></script>","<script src=\"/ui/twilio-sync.min.js\" defer></script><script src=\"/ui/sync-bridge.js\" defer></script>");
h=h.replace("Text it. Say it. Watch it happen.","Say it. Watch it happen.");
if(!h.includes("sync-bridge"))throw Error("display script tag not found");fs.writeFileSync(process.argv[1]+"/assets/index.html",h);' "$OUT"
node $HERE/bundle.cjs $HERE/lib/hosted.cjs "$OUT/functions/game.private.js"
cp $HERE/lib/loader.cjs "$OUT/functions/loader.private.js"
for f in $HERE/functions/*.js; do [ "$(basename "$f")" = sms.protected.js ] || cp "$f" "$OUT/functions/"; done
cat > "$OUT/package.json" <<'JSON'
{ "name": "phone-arcade", "private": true, "dependencies": { "@twilio/runtime-handler": "2.1.2" } }
JSON
du -sh "$OUT/assets"; ls "$OUT/functions"
