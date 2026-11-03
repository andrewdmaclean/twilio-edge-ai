#!/usr/bin/env bash
# Add, remove or list the models in the deployed twilio-llm Service, one at a time (see services/llm/model.cjs):
#   bash services/llm/model.sh list
#   bash services/llm/model.sh add smollm2-360m
#   bash services/llm/model.sh remove smollm2-360m
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -f .env ]; then set -a; . ./.env; set +a; fi
exec node services/llm/model.cjs "$@"
