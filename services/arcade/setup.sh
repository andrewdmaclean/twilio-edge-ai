#!/usr/bin/env bash
# One-time setup + deploy for Phone Arcade (Tiny Tanks + The Incredible Machine) on Twilio. Creates: 1 Sync Service (not public), 1 API key (for display
# tokens; the secret goes only into the deploy folder's .env, never printed), 1 Serverless Service (public
# *.twil.io domain), and points (613) 704-5493's incoming calls at /arcade (voice only). Safe to re-run: existing pieces are reused.
set -euo pipefail
cd "$(dirname "$0")/../.."
# Credentials from the repo's .env (git-ignored; see .env.example). The Twilio CLI reads TWILIO_ACCOUNT_SID and
# TWILIO_AUTH_TOKEN from the environment, so every CLI step below runs with the account credentials.
if [ -f .env ]; then set -a; . ./.env; set +a; fi
D=/private/tmp/claude-501/-Users-andrewmaclean-GitHub-twilio-llm/b9258595-a799-46f9-ba95-195cd288cd7c/scratchpad/arcade-deploy
NUMBER_SID=PN839e4cf5b8d4804e0eee1896a0ec2df7
PHONE=+16137045493
services/arcade/build.sh "$D" "$PHONE" > /dev/null
touch "$D/.env"; chmod 600 "$D/.env"
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const x=Array.isArray(j)?j[0]:j;process.stdout.write(String(x[process.argv[1]]))})' "$1"; }
if ! grep -q '^SYNC_SERVICE_SID=' "$D/.env"; then
  echo "Creating Sync Service…"
  echo "SYNC_SERVICE_SID=$(twilio api:sync:v1:services:create --friendly-name phone-arcade -o json | json sid)" >> "$D/.env"
fi
if ! grep -q '^API_KEY=' "$D/.env" && [ -n "${SYNC_API_KEY:-}" ] && [ -n "${SYNC_API_SECRET:-}" ]; then
  { echo "API_KEY=$SYNC_API_KEY"; echo "API_SECRET=$SYNC_API_SECRET"; } >> "$D/.env"
fi
if ! grep -q '^API_KEY=' "$D/.env"; then
  echo "Creating API key…"
  if ! K=$(twilio api:core:keys:create --friendly-name phone-arcade -o json 2>&1) || ! echo "$K" | grep -q '"secret"'; then
    # A CLI profile logged in with an API key cannot create keys; the account Auth Token can. Ask for it once,
    # use it for this one command only, and never store it.
    echo "Your CLI login can't create API keys. Add TWILIO_AUTH_TOKEN to .env (see .env.example), or enter it now."
    read -r -s -p "Auth Token (hidden, used once, not saved): " TOKEN; echo
    ACCOUNT=$(twilio profiles:list 2>/dev/null | awk '$NF=="true"{print $2}')
    K=$(TWILIO_ACCOUNT_SID="$ACCOUNT" TWILIO_AUTH_TOKEN="$TOKEN" twilio api:core:keys:create --friendly-name phone-arcade -o json 2>&1) || true
    unset TOKEN
    echo "$K" | grep -q '"secret"' || { echo "Still could not create the key: $(echo "$K" | grep -o '"message": "[^"]*"' | head -1)"; exit 1; }
  fi
  { echo "API_KEY=$(echo "$K" | json sid)"; echo "API_SECRET=$(echo "$K" | json secret)"; } >> "$D/.env"
fi
echo "Deploying (about 3 minutes to upload 245 MB)…"
twilio serverless:deploy --cwd "$D" --service-name phone-arcade --runtime node24 --production > "$D/../arcade-deploy.log" 2>&1 || { tail -20 "$D/../arcade-deploy.log"; exit 1; }
SID=$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(Object.values(j)[0].serviceSid)' "$D/.twiliodeployinfo")
DOMAIN=$(twilio api:serverless:v1:services:environments:list --service-sid "$SID" -o json | json domainName)
twilio phone-numbers:update "$NUMBER_SID" --voice-url "https://$DOMAIN/arcade" > /dev/null
echo "Done. Tiny Tanks screen:    https://$DOMAIN/tanks.html"
echo "      Machine screen:       https://$DOMAIN/machine.html"
echo "      Arcade (both links):  https://$DOMAIN/index.html"
echo "Call $PHONE: press 1 for Tiny Tanks, 2 for The Incredible Machine."
