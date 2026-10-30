#!/usr/bin/env bash
# Store a Twilio API key (made in the Console) for the big screen's Sync tokens. The secret is read without echo
# and written only to the deploy folder's .env (mode 600).
set -euo pipefail
D=/private/tmp/claude-501/-Users-andrewmaclean-GitHub-twilio-llm/b9258595-a799-46f9-ba95-195cd288cd7c/scratchpad/arcade-deploy
read -r -p "API key SID (starts with SK): " SID
[[ "$SID" =~ ^SK[0-9a-f]{32}$ ]] || { echo "That does not look like an API key SID (SK + 32 hex characters)."; exit 1; }
read -r -s -p "API key secret (hidden): " SECRET; echo
[ ${#SECRET} -ge 20 ] || { echo "That secret looks too short."; exit 1; }
touch "$D/.env"; chmod 600 "$D/.env"
grep -v -E '^(API_KEY|API_SECRET)=' "$D/.env" > "$D/.env.tmp" || true
{ cat "$D/.env.tmp"; echo "API_KEY=$SID"; echo "API_SECRET=$SECRET"; } > "$D/.env"; rm -f "$D/.env.tmp"; chmod 600 "$D/.env"
echo "Saved. Now run: bash services/arcade/setup.sh"
