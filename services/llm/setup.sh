#!/usr/bin/env bash
# Set up and deploy twilio-llm: Granite-4.0-350M answering SMS, calls and an OpenAI-compatible API from inside a
# Twilio Function, with a playground. Creates (once; re-runs reuse them and redeploy):
#   1 Serverless Service "twilio-llm" (one public *.twil.io domain), 1 Sync Service (setup + turn log, not public),
#   1 API key (signs the playground's Sync tokens), and points the phone number's SMS and voice webhooks at it.
# Credentials: TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN from the repo's .env (the Twilio CLI reads them), plus
# LLM_PHONE_NUMBER, the number to connect.
# Secrets go only into .deploy/llm/.env (git-ignored). Undo everything: services/llm/teardown.sh
# The deploy carries Granite; add other models one at a time with services/llm/model.sh add <id>. A re-run keeps them.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
: "${TWILIO_ACCOUNT_SID:?Add TWILIO_ACCOUNT_SID to .env (see .env.example)}"
: "${TWILIO_AUTH_TOKEN:?Add TWILIO_AUTH_TOKEN to .env (see .env.example)}"
: "${LLM_PHONE_NUMBER:?Add LLM_PHONE_NUMBER to .env: the Twilio number to connect (see .env.example)}"
PHONE=$LLM_PHONE_NUMBER
D=.deploy/llm
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const x=Array.isArray(j)?j[0]:j;process.stdout.write(x?String(x[process.argv[1]]??""):"")})' "$1"; }
random() { node -e 'process.stdout.write(require("crypto").randomBytes(18).toString("base64url"))'; }
has() { grep -q "^$1=" "$D/.env"; }

echo "Building…"
mkdir -p "$D"
node services/llm/model.cjs snapshot > "$D/models-added.json" # models added with model.sh, kept below
services/llm/build.sh "$D" > /dev/null
touch "$D/.env"; chmod 600 "$D/.env"
NUMBER_SID=$(twilio api:core:incoming-phone-numbers:list --phone-number "$PHONE" -o json | json sid)
[ -n "$NUMBER_SID" ] || { echo "$PHONE is not a number on this account"; exit 1; }
# What the number pointed at before, so teardown.sh can put it back.
if [ ! -f "$D/number-before.json" ]; then
  twilio api:core:incoming-phone-numbers:fetch --sid "$NUMBER_SID" -o json \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const n=JSON.parse(s)[0];console.log(JSON.stringify({sid:n.sid,smsUrl:n.smsUrl||"",voiceUrl:n.voiceUrl||"",smsApplicationSid:n.smsApplicationSid||"",voiceApplicationSid:n.voiceApplicationSid||""}))})' > "$D/number-before.json"
fi
if ! has SYNC_SERVICE_SID; then
  echo "Creating Sync Service…"
  echo "SYNC_SERVICE_SID=$(twilio api:sync:v1:services:create --friendly-name twilio-llm -o json | json sid)" >> "$D/.env"
fi
if ! has API_KEY; then
  echo "Creating API key…"
  K=$(twilio api:core:keys:create --friendly-name twilio-llm -o json)
  { echo "API_KEY=$(echo "$K" | json sid)"; echo "API_SECRET=$(echo "$K" | json secret)"; } >> "$D/.env"
fi
has PLAYGROUND_KEY || echo "PLAYGROUND_KEY=$(random)" >> "$D/.env"
has API_TOKEN || echo "API_TOKEN=$(random)" >> "$D/.env"
has PHONE_NUMBER || echo "PHONE_NUMBER=$PHONE" >> "$D/.env"

echo "Deploying (about 3 minutes to upload 240 MB)…"
twilio serverless:deploy --cwd "$D" --service-name twilio-llm --runtime node24 --production > "$D/deploy.log" 2>&1 || { tail -20 "$D/deploy.log"; exit 1; }
node services/llm/model.cjs reattach "$D/models-added.json"
SID=$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.values(j)[0].serviceSid)' "$D/.twiliodeployinfo")
DOMAIN=$(twilio api:serverless:v1:services:environments:list --service-sid "$SID" -o json | json domainName)
twilio api:core:incoming-phone-numbers:update --sid "$NUMBER_SID" \
  --sms-url "https://$DOMAIN/sms" --sms-method POST \
  --voice-url "https://$DOMAIN/voice" --voice-method POST > /dev/null
N=$(twilio api:core:incoming-phone-numbers:fetch --sid "$NUMBER_SID" -o json)
[ -z "$(echo "$N" | json smsApplicationSid)" ] || echo "Note: $PHONE has an SMS app set, which wins over its SMS URL."
[ -z "$(echo "$N" | json voiceApplicationSid)" ] || echo "Note: $PHONE has a voice app set, which wins over its voice URL."

KEY=$(grep '^PLAYGROUND_KEY=' "$D/.env" | cut -d= -f2-)
# The API key is not printed: it stays in $D/.env (and the Service's environment variables).
cat <<DONE

Done. The model warms up on first use (about 30 seconds).

Playground (opens with your key):
  Generative LLM  https://$DOMAIN/playground.html#key=$KEY
  System 1        https://$DOMAIN/systemone.html#key=$KEY

Text or call $PHONE

OpenAI-compatible API: https://$DOMAIN/v1
The API key is API_TOKEN in $D/.env. To use it:
  export TWILIO_LLM_API_KEY=\$(grep ^API_TOKEN= $D/.env | cut -d= -f2-)
  curl https://$DOMAIN/v1/chat/completions \\
    -H "Authorization: Bearer \$TWILIO_LLM_API_KEY" \\
    -H "Content-Type: application/json" \\
    -d '{"messages":[{"role":"user","content":"Hi, this is Maya. Can you call me after 3pm about my delivery?"}]}'

More models (one at a time; pick them in the playground):
  bash services/llm/model.sh list
  bash services/llm/model.sh add smollm2-360m

Keys are in $D/.env. Remove everything: bash services/llm/teardown.sh
DONE
