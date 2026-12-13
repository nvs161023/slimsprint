#!/usr/bin/env bash
# Package the checked-out, tested source only. Never access cloud credentials.
set -euo pipefail
umask 077
root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:?Output directory required}
mkdir -p "$out"
out=$(cd "$out" && pwd)
case "$out/" in "$root/"*) echo "Output must be outside repository" >&2; exit 1;; esac
test -z "$(ls -A "$out")" || { echo "Output directory not empty" >&2; exit 1; }
rev=$(git -C "$root" rev-parse HEAD)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$root"
# CI already built frontend assets; source catalog check ran before that build.
# Read backend files from the exact committed revision, not the working tree.
for f in core.js index.js ydb.js mail-worker.js payments.js live-payments.js live-refund-ledger.js notifications.js private-content.js catalog.json package.json; do
  git show "$rev:backend/account/auth/$f" > "$tmp/$f"
done
git show "$rev:backend/account/payment-core.js" > "$tmp/payment-core.js"
git show "$rev:backend/smart-cooking/core.js" > "$tmp/smart-cooking-core.js"
cd "$tmp"
npm install --package-lock-only --ignore-scripts --no-audit --no-fund
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
for f in *.js; do node --check "$f"; done
node -e 'const a=require("./index"); const b=require("./mail-worker"); if(typeof a.handler!=="function"||typeof b.handler!=="function")throw Error("Missing handler"); const c=require("./catalog.json"); console.log("PACKAGED_RECIPES",Object.keys(c).length)'
printf '%s\n' "$rev" > BUILD_COMMIT
sha256sum core.js index.js ydb.js mail-worker.js payments.js live-payments.js live-refund-ledger.js notifications.js private-content.js catalog.json package.json package-lock.json payment-core.js smart-cooking-core.js BUILD_COMMIT > SOURCE_SHA256SUMS
zip -q "$out/prod-account-source.zip" core.js index.js ydb.js mail-worker.js payments.js live-payments.js live-refund-ledger.js notifications.js private-content.js catalog.json package.json package-lock.json payment-core.js smart-cooking-core.js BUILD_COMMIT SOURCE_SHA256SUMS
cp BUILD_COMMIT "$out/"
cp SOURCE_SHA256SUMS "$out/"
cd "$out"
sha256sum prod-account-source.zip > SHA256SUMS
echo "SOURCE_BUNDLE_READY $rev"
