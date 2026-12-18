#!/bin/bash
# Build and install the extension using Node v23+ (required by @vscode/vsce 3.x).
# Searches NVM directories for a compatible node binary.
set -e

NODE_BIN=""
# Try NVM locations in order of preference (v23, v22, v20, v18 - any v18+)
for v in 23 22 21 20 19 18; do
  candidate="$HOME/.nvm/versions/node/v${v}"*"/bin/node"
  for match in $candidate; do
    if [ -x "$match" ]; then
      NODE_BIN="$match"
      break 2
    fi
  done
done

if [ -z "$NODE_BIN" ]; then
  echo "Error: No Node.js v18+ found in ~/.nvm/versions/node/." >&2
  echo "Run: nvm install 23  # or any v18+" >&2
  exit 1
fi

echo "Using Node: $NODE_BIN ($("$NODE_BIN" --version))"
"$NODE_BIN" ./node_modules/typescript/bin/tsc -p ./
# The Marketplace ignores GitHub's theme-specific images and would show both logos.
sed '/#gh-dark-mode-only/d' README.md > out/README.md
"$NODE_BIN" ./node_modules/@vscode/vsce/vsce package --allow-missing-repository --readme-path out/README.md
"$NODE_BIN" scripts/install-vsix.js
