#!/usr/bin/env bash
# One-command deploy: refresh data snapshots and push to GitHub Pages.
set -euo pipefail
cd "$(dirname "$0")"

NODE="${NODE:-node}"
command -v "$NODE" >/dev/null || NODE="$HOME/tools/node-v22.23.4-linux-x64/bin/node"

"$NODE" scripts/fetch.mjs

git add data/
if git diff --cached --quiet; then
  echo "data unchanged"
else
  git commit -m "chore: refresh market data $(date -u +%Y-%m-%dT%H:%M:%SZ)"
fi
git push

echo "deployed — Pages will update within a minute or two"
