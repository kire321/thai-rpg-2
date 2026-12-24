#!/usr/bin/env bash
# Deploy the built app to GitHub Pages: https://kire321.github.io/thai-rpg-2
#
# Usage:
#   GH_PAT=<fine-grained PAT with contents:write on kire321/thai-rpg-2> \
#     bash tools/deploy-ghpages.sh ["commit message"]
#
# The PAT is read from the environment only — it is never written to disk,
# never committed, and never logged. The script force-pushes a fresh gh-pages
# branch built from dist/ (the gh-pages branch is deploy output, not source).

set -euo pipefail
cd "$(dirname "$0")/.."

npm run build

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
cp -r dist "$WORK/site"
touch "$WORK/site/.nojekyll"   # keep Jekyll from eating any future _folders
cd "$WORK/site"

git init -q -b gh-pages
git config user.name kire321
git config user.email 3305188+kire321@users.noreply.github.com
git add -A
git diff --cached --quiet || git commit -q -m "${1:-deploy: $(date -u +%Y-%m-%dT%H:%M:%SZ)}"

# HTTP/1.1 + big postBuffer: the ~23MB pack intermittently dies on the HTTP/2
# sideband with HTTP 500 (seen 2026-11-29). See knowledge-base deploy gotchas.
git -c http.version=HTTP/1.1 -c http.postBuffer=524288000 \
  -c credential.helper='!f() { echo username=x-access-token; echo "password=${GH_PAT:?GH_PAT env var missing}"; }; f' \
  push -f https://github.com/kire321/thai-rpg-2.git gh-pages

# Enable Pages on the repo if it isn't already (idempotent; 409 = already on).
curl -sf -X PUT -H "Authorization: Bearer $GH_PAT" -H "Content-Type: application/json" \
  -d '{"source":{"branch":"gh-pages","path":"/"}}' \
  https://api.github.com/repos/kire321/thai-rpg-2/pages >/dev/null || true

echo "Deployed to https://kire321.github.io/thai-rpg-2/"
