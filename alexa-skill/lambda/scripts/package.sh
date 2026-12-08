#!/usr/bin/env bash
# Builds dist/pantryrun-alexa.zip for upload to AWS Lambda (handler: index.handler).
set -euo pipefail
cd "$(dirname "$0")/.."
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
cp index.js core.js package.json package-lock.json "$stage/"
cp ../../google-assistant-webhook/index.js "$stage/voice-core.js"
(cd "$stage" && npm ci --omit=dev --no-audit --no-fund --silent)
mkdir -p dist
rm -f dist/pantryrun-alexa.zip
(cd "$stage" && zip -qr "$OLDPWD/dist/pantryrun-alexa.zip" .)
echo "Built $(pwd)/dist/pantryrun-alexa.zip"
