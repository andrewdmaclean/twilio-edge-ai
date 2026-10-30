#!/usr/bin/env bash
# Assemble the temporary test Service: Granite Q4_K_M in 20 MB chunks, three LoRA adapters and the llama.cpp
# bundle as PROTECTED assets (outside Lambda's 50 MB package), a private manifest, and the test Function.
# Usage: build.sh OUT_DIR
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=$1; HERE=experiments/twilio-game-adapters
rm -rf "$OUT"; mkdir -p "$OUT/assets" "$OUT/functions"
split -b 20000000 -d -a 2 hf/shortlist/granite-4.0-350m-Q4_K_M.gguf "$OUT/assets/model-"
for f in "$OUT"/assets/model-??; do mv "$f" "$f.protected.bin"; done
cp hf/game-training-v3/selected.gguf "$OUT/assets/commands.protected.bin"
cp hf/twill-training-v5/selected.gguf "$OUT/assets/twill.protected.bin"
cp hf/puzzle-training-v5.1/selected.gguf "$OUT/assets/designer.protected.bin"
for f in hf/llamacpp-bundle/*.gz; do cp "$f" "$OUT/assets/llama-$(basename "$f").protected.bin"; done
node -e '
const fs=require("fs"),d=process.argv[1]+"/assets",names=fs.readdirSync(d).map(f=>f.replace(".protected",""));
fs.writeFileSync(d+"/manifest.private.json",JSON.stringify({model:names.filter(n=>n.startsWith("model-")).sort(),bundle:names.filter(n=>n.startsWith("llama-"))},null,1));' "$OUT"
cp $HERE/function.js "$OUT/functions/test.js"
cp $HERE/run-case.cjs "$OUT/functions/run-case.private.js"
cp $HERE/loader.js "$OUT/functions/loader.private.js"
# Functions get hashed file names, so relative requires break: inline seeded-random into guided-decode.
node -e '
const fs=require("fs"),rand=fs.readFileSync("scripts/seeded-random.cjs","utf8").replace(/module\.exports.*$/m,"");
const g=fs.readFileSync("scripts/guided-decode.cjs","utf8").replace(/const \{ seededRandom \} = require\(.*\);/,()=>rand);
if(g.includes("require(\"./")||g.includes("require(\x27./"))throw Error("relative require left");fs.writeFileSync(process.argv[1],g);' "$OUT/functions/guided-decode.private.js"
cat > "$OUT/package.json" <<'JSON'
{ "name": "twilio-llm-adapters-test", "private": true, "dependencies": { "@twilio/runtime-handler": "2.1.2" } }
JSON
printf 'TEST_KEY=%s\n' "$(openssl rand -hex 16)" > "$OUT/.env"
du -sh "$OUT/assets"; ls "$OUT/assets" | wc -l
