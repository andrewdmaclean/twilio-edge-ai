#!/usr/bin/env bash
# Assemble the temporary benchmark Service in .deploy/bench: the models in MODELS below as protected 20 MB
# pieces, the llama.cpp bundle (protected), the manifest (private) and one public Function, /bench, that needs BENCH_KEY.
# Deploy: research/twilio-bench/deploy.sh. Remove: research/twilio-bench/teardown.sh.
set -euo pipefail
cd "$(dirname "$0")/../.."
OUT=.deploy/bench
# id:file pairs; ids match MODELS in lib.cjs. 2026-11-03 run 1: laya-q4_0 + qwen3-0.6b-q4_0; run 2: these.
# Run 3: laya-q4_0 + granite-4.0-350m, plus aliases (same pieces) for the --no-repack / --load-mode none variants.
MODELS="laya-q4_0:hf/models/Laya-Q4_0.gguf" # run 4 (fanout.cjs); run 3 added granite-4.0-350m
ALIASES=""
for pair in $MODELS; do [ -f "${pair#*:}" ] || { echo "Missing ${pair#*:}"; exit 1; }; done
mkdir -p "$OUT"; rm -rf "$OUT/assets" "$OUT/functions"; mkdir -p "$OUT/assets" "$OUT/functions"
for pair in $MODELS; do
  id=${pair%%:*}; f=${pair#*:}; mkdir -p "$OUT/assets/models/$id"
  split -b 20000000 -d -a 2 "$f" "$OUT/assets/models/$id/"
  for p in "$OUT"/assets/models/"$id"/??; do mv "$p" "$p.protected.bin"; done
done
for f in hf/llamacpp-bundle/*.gz; do cp "$f" "$OUT/assets/llama-$(basename "$f").protected.bin"; done
node -e '
const fs=require("fs"),{manifestFor}=require("./services/llm/model.cjs"),d=process.argv[1]+"/assets";
const paths=fs.readdirSync(d,{recursive:true}).filter(f=>f.includes(".protected.")).map(f=>"/"+f.replace(".protected",""));
const m=manifestFor(paths);for(const a of (process.argv[2]||"").split(" ").filter(Boolean)){const[id,of]=a.split(":");m.models[id]=m.models[of];}
fs.writeFileSync(d+"/manifest.private.json",JSON.stringify(m));' "$OUT" "${ALIASES:-}"
cp research/twilio-bench/bench.js "$OUT/functions/bench.js"
node runtime/twilio/bundle.cjs research/twilio-bench/lib.cjs "$OUT/functions/bench-lib.private.js" > /dev/null
cp runtime/twilio/loader.cjs "$OUT/functions/loader.private.js"
echo '{ "name": "twilio-llm-bench", "private": true, "dependencies": { "@twilio/runtime-handler": "2.1.2" } }' > "$OUT/package.json"
[ -f "$OUT/.env" ] || { echo "BENCH_KEY=$(node -e 'process.stdout.write(require("crypto").randomBytes(18).toString("base64url"))')" > "$OUT/.env"; chmod 600 "$OUT/.env"; }
echo "built $OUT: $(du -sh "$OUT/assets" | cut -f1) of assets"
