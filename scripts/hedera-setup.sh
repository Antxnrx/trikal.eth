#!/usr/bin/env bash
# Hedera testnet: build, deploy the vault + HCS topic, fund it, publish vault and topic on trikal.eth.
# Needs testnet HBAR on the owner and agent keys.
set -euo pipefail
cd "$(dirname "$0")/.."
(cd contracts && forge build)
TRIKAL_NETWORK=testnet npx tsx agent/src/deploy.ts
TRIKAL_NETWORK=testnet npx tsx agent/src/fund.ts "${WRAP:-40}" "${SWAP:-40}" "${FEES:-10}"
[ -f deployments/ens.json ] && npx tsx agent/src/ens.ts records || echo "ENS not set up yet: run scripts/sepolia-setup.sh, then npx tsx agent/src/ens.ts records"
echo "Start the agent: TRIKAL_NETWORK=testnet npm run agent   (and the scorer: npm run score, every few hours)"
