#!/usr/bin/env bash
# Remove the temporary benchmark Service by its exact SID, then delete .deploy/bench.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
F=.deploy/bench/.twiliodeployinfo
[ -f "$F" ] || { echo "Nothing to remove ($F not found)."; exit 0; }
SID=$(node -e 'console.log(Object.values(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")))[0].serviceSid)' "$F")
twilio api:serverless:v1:services:remove --sid "$SID" && echo "Removed Service $SID"
rm -rf .deploy/bench; echo "Deleted .deploy/bench"
