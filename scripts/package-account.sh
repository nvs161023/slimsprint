#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
output=${1:?Specify the output directory outside the repository}
mkdir -p "$output"
for f in core.js index.js ydb.js mail-worker.js payments.js live-payments.js live-refund-ledger.js notifications.js catalog.json package.json; do cp "$root/backend/account/auth/$f" "$output/"; done
cp "$root/backend/account/payment-core.js" "$output/payment-core.js"
cp "$root/backend/smart-cooking/core.js" "$output/smart-cooking-core.js"
