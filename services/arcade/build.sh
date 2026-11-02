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
# One page per game (/tanks.html, /machine.html), each with its own config: its board, its events list and its key
# on the /arcade menu. The landing page (/index.html) links to both.
node - "$OUT" "$PHONE" <<'NODE'
const fs = require('fs'), [out, phone] = process.argv.slice(2);
const display = /^\+1(\d{3})(\d{3})(\d{4})$/.test(phone) ? phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : phone;
const GAMES = { tanks: { name: 'Tiny Tanks', key: 1, room: 'tanks-main', events: 'tanks-events' },
  machine: { name: 'The Incredible Machine', key: 2, room: 'machine-main', events: 'machine-events' } };
// Every page: the number, Sync access, the caller's keypad choice (Sync document) and where each game lives.
const SHARED = { phoneNumber: phone, phoneDisplay: display, syncTokenUrl: '/sync-token', arcade: 'arcade', pages: { tanks: '/tanks.html', machine: '/machine.html' } };
const base = fs.readFileSync('assets/index.html', 'utf8');
const swap = (h, a, b) => { if (!h.includes(a)) throw Error('hosted page text not found: ' + a); return h.replace(a, b); };
for (const [game, g] of Object.entries(GAMES)) {
  const config = { ...SHARED, game, key: g.key, room: g.room, events: g.events, contact: 'call', roomCode: null, eventsUrl: null };
  fs.writeFileSync(`${out}/assets/ui/config-${game}.js`, '// Public display settings only. Never put credentials here.\nwindow.PHONE_ARCADE_CONFIG = ' + JSON.stringify(config) + ';\n');
  let h = base;
  h = swap(h, '<title>Phone Arcade · Tiny Tanks & The Incredible Machine</title>', `<title>${g.name} · Phone Arcade</title>`);
  h = swap(h, '<script src="/ui/config.js" defer></script>', `<script src="/ui/config-${game}.js" defer></script>`);
  h = swap(h, '<script src="/ui/preview.js" defer></script>', '<script src="/ui/twilio-sync.min.js" defer></script><script src="/ui/sync-bridge.js" defer></script>');
  // Call-only copy; every phrase must exist so a wording change upstream fails the build.
  h = swap(h, 'Text it. Say it. Watch it happen.', 'Say it. Watch it happen.');
  h = swap(h, 'Make your next move with a text or a call.', 'Make your next move with a call.');
  h = swap(h, '<li>Text or call the displayed game number and use the room code to join.</li>', `<li>Call the number on the screen and press ${g.key} for ${g.name}.</li>`);
  h = swap(h, '<a class="brand" href="/"', '<a class="brand" href="/index.html"');
  fs.writeFileSync(`${out}/assets/${game}.html`, h);
}
fs.writeFileSync(`${out}/assets/ui/config-arcade.js`, '// Public display settings only. Never put credentials here.\nwindow.PHONE_ARCADE_CONFIG = ' + JSON.stringify(SHARED) + ';\n');
fs.writeFileSync(`${out}/assets/index.html`, fs.readFileSync('services/arcade/assets/index.html', 'utf8').replaceAll('{{PHONE}}', phone).replaceAll('{{PHONE_DISPLAY}}', display));
NODE
node $HERE/bundle.cjs $HERE/lib/arcade.cjs "$OUT/functions/game.private.js"
cp $HERE/lib/loader.cjs "$OUT/functions/loader.private.js"
for f in $HERE/functions/*.js; do [ "$(basename "$f")" = sms.protected.js ] || cp "$f" "$OUT/functions/"; done
cat > "$OUT/package.json" <<'JSON'
{ "name": "phone-arcade", "private": true, "dependencies": { "@twilio/runtime-handler": "2.1.2" } }
JSON
du -sh "$OUT/assets"; ls "$OUT/functions"
