#!/usr/bin/env bash
# Deploy the temporary benchmark Service (one Service, one public *.twil.io domain; /bench needs BENCH_KEY).
# Remove it right after the run: research/twilio-bench/teardown.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
research/twilio-bench/build.sh
twilio serverless:deploy --cwd .deploy/bench --service-name twilio-llm-bench --runtime node24 --production > .deploy/bench/deploy.log 2>&1 || { tail -20 .deploy/bench/deploy.log; exit 1; }
SID=$(node -e 'console.log(Object.values(JSON.parse(require("fs").readFileSync(".deploy/bench/.twiliodeployinfo","utf8")))[0].serviceSid)')
echo "deployed $SID: https://$(twilio api:serverless:v1:services:environments:list --service-sid "$SID" -o json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].domainName))')/bench"
