#!/usr/bin/env bash
# Builds Her's on-device speech recognition bundle (app/lib/stt.js).
# It's built during each automatic build instead of being stored in the repo.
set -e
D=$(mktemp -d)
cd "$D"
npm init -y >/dev/null
npm install --no-audit --no-fund @huggingface/transformers@4.3.2 esbuild@0.25.10 >/dev/null
echo "export { pipeline, env } from '@huggingface/transformers';" > entry.mjs
npx esbuild entry.mjs --bundle --format=esm --platform=browser --minify --outfile="$OLDPWD/app/lib/stt.js"
echo "built app/lib/stt.js"
