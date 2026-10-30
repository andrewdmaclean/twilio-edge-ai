#!/usr/bin/env bash
# Deploy the ONE temporary test Service (one *.twil.io domain). Delete it after the test.
set -euo pipefail
D=/private/tmp/claude-501/-Users-andrewmaclean-GitHub-twilio-llm/b9258595-a799-46f9-ba95-195cd288cd7c/scratchpad/adapters-deploy
cd "$D"
twilio serverless:deploy --cwd "$D" \
  --service-name twilio-llm-adapters-test \
  --runtime node24 --environment test
