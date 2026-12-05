#!/usr/bin/env bash
# One-time Sepolia setup: governed account, trikal.eth, roles, one allowed action, refusals,
# and the time-locked mandate request. Needs ~0.02 Sepolia ETH on the owner key. Safe to re-run:
# each step records its transaction and skips work already done.
set -euo pipefail
cd "$(dirname "$0")/.."
G="npx tsx agent/src/governed.ts"; E="npx tsx agent/src/ens.ts"
[ -f deployments/governed.json ] && grep -q fund-broadcaster deployments/governed.json || $G fund-roles
$G mint
$E setup
$G configure
$G score "mode=AI windows=0 (setup)"
grep -q rejected-agent-mandate deployments/governed.json || $G reject-agent
grep -q rejected-scorer-other-target deployments/governed.json || $G reject-target
grep -q rejected-agent-direct deployments/ens.json || $E reject-ens
grep -q mandate-request deployments/governed.json || $G request-mandate "$(cat ens/mandate.json)"
grep -q rejected-early-approve deployments/governed.json || $G early-approve
$G status
echo "Approve the mandate after the time lock: npx tsx agent/src/governed.ts approve"
