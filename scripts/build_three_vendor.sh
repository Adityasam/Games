#!/bin/sh
# Rebuilds games/shadow_match/static/vendor/three.min.js from the npm package.
# Only needed to upgrade Three.js; the built file is committed.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
cd "$TMP"
npm init -y >/dev/null
npm install --no-save three@0.187.0 esbuild@0.25 >/dev/null
cp "$ROOT/scripts/three-entry.js" entry.js
npx esbuild entry.js --bundle --minify --format=esm --legal-comments=inline \
  --outfile="$ROOT/games/shadow_match/static/vendor/three.min.js"
cp node_modules/three/LICENSE "$ROOT/games/shadow_match/static/vendor/three.LICENSE"
