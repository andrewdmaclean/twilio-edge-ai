#!/usr/bin/env bash
# Remove what setup.sh created, by exact SID: the twilio-llm Service, its Sync Service and API key. Then put the
# phone number's SMS and voice webhooks back to what they were before setup.sh, and delete .deploy/llm.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
D=.deploy/llm
[ -d "$D" ] || { echo "Nothing to remove ($D not found)."; exit 0; }
val() { grep "^$1=" "$D/.env" 2>/dev/null | cut -d= -f2- || true; }
field() { node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.argv[2]])' "$D/number-before.json" "$1"; }
if [ -f "$D/.twiliodeployinfo" ]; then
  SID=$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.values(j)[0].serviceSid)' "$D/.twiliodeployinfo")
  twilio api:serverless:v1:services:remove --sid "$SID" && echo "Removed Service $SID"
fi
S=$(val SYNC_SERVICE_SID); [ -z "$S" ] || { twilio api:sync:v1:services:remove --sid "$S" && echo "Removed Sync Service $S"; }
K=$(val API_KEY); [ -z "$K" ] || { twilio api:core:keys:remove --sid "$K" && echo "Removed API key $K"; }
if [ -f "$D/number-before.json" ]; then
  N=$(field sid)
  twilio api:core:incoming-phone-numbers:update --sid "$N" --sms-url "$(field smsUrl)" --voice-url "$(field voiceUrl)" > /dev/null
  NOW=$(twilio api:core:incoming-phone-numbers:fetch --sid "$N" -o json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const n=JSON.parse(s)[0];console.log((n.smsUrl||"")+" "+(n.voiceUrl||""))})')
  if [ "$NOW" = "$(field smsUrl) $(field voiceUrl)" ]; then echo "Restored the number's webhooks."; else echo "Check $N: its webhooks are now: $NOW"; fi
fi
rm -rf "$D"; echo "Deleted $D"
