#!/usr/bin/env bash
# Assemble the Phone Arcade Service: model + command adapter + llama.cpp as PROTECTED assets, the big-screen
# display as public assets, and the Functions (sms, twill, warm, sync-token). Keeps OUT/.env and deploy info.
# Usage: build.sh OUT_DIR PHONE_NUMBER
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=$1; PHONE=$2; HERE=services/arcade
SDK=/private/tmp/claude-501/-Users-andrewmaclean-GitHub-twilio-llm/b9258595-a799-46f9-ba95-195cd288cd7c/scratchpad/sync-sdk/package
mkdir -p "$OUT"; rm -rf "$OUT/assets" "$OUT/functions"; mkdir -p "$OUT/assets/ui" "$OUT/functions"
split -b 20000000 -d -a 2 hf/shortlist/granite-4.0-350m-Q4_K_M.gguf "$OUT/assets/model-"
for f in "$OUT"/assets/model-??; do mv "$f" "$f.protected.bin"; done
ADAPTER=$(node -p "require('./services/arcade/model.json').adapter")
cp "$ADAPTER" "$OUT/assets/commands.protected.bin"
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
window.PHONE_ARCADE_CONFIG = { phoneNumber: '$PHONE', roomCode: null, eventsUrl: null, syncTokenUrl: '/sync-token', rooms: { tanks: 'tanks-main', machine: 'machine-main' }, arcade: 'arcade', events: 'arcade-events', contact: 'call' };
JS
node -e '
const fs=require("fs");let h=fs.readFileSync("assets/index.html","utf8");
h=h.replace("<script src=\"/ui/preview.js\" defer></script>","<script src=\"/ui/twilio-sync.min.js\" defer></script><script src=\"/ui/sync-bridge.js\" defer></script>");
// Call-only copy for the hosted page; every phrase must exist so a wording change upstream fails the build.
for(const [a,b] of [["Text it. Say it. Watch it happen.","Say it. Watch it happen."],["Make your next move with a text or a call.","Make your next move with a call."],
  ["<li>Text or call the displayed game number and use the room code to join.</li>","<li>Call the number on the screen, then press 1 for Tiny Tanks or 2 for The Incredible Machine.</li>"]]){
  if(!h.includes(a))throw Error("hosted copy not found: "+a);h=h.replace(a,b);}
if(!h.includes("sync-bridge"))throw Error("display script tag not found");fs.writeFileSync(process.argv[1]+"/assets/index.html",h);' "$OUT"
node $HERE/bundle.cjs $HERE/lib/hosted.cjs "$OUT/functions/game.private.js"
cp $HERE/lib/loader.cjs "$OUT/functions/loader.private.js"
for f in $HERE/functions/*.js; do [ "$(basename "$f")" = sms.protected.js ] || cp "$f" "$OUT/functions/"; done
cat > "$OUT/package.json" <<'JSON'
{ "name": "phone-arcade", "private": true, "dependencies": { "@twilio/runtime-handler": "2.1.2" } }
JSON
du -sh "$OUT/assets"; ls "$OUT/functions"
