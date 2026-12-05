# trikal

[![CI](https://github.com/Antxnrx/trikal.eth/actions/workflows/ci.yml/badge.svg)](https://github.com/Antxnrx/trikal.eth/actions/workflows/ci.yml)

> On 28 September 2026, at 09:00 UTC, HBAR rose 11% against USDC in one hour ([data](replay/data/pool9-hourly.json)). A liquidity range set an hour earlier was suddenly out of range and earning nothing. Re-centre now and pay to lock the move in, or wait for it to come back? **Who should make that call with your money: an AI, or a simple rule?** trikal lets an AI and a simple rule compete for it. The contract keeps score, and when the AI trails, the contract gives the money to the rule.

[Live page](https://trikal.aexiz.in/) · demo video: TODO(live) · [vault on HashScan](https://hashscan.io/testnet/contract/0x6696004bb694789973a5316aed3A37f8197A68BD) · [decision log](https://hashscan.io/testnet/topic/0.0.11747455) · [trikal.eth governed account](https://sepolia.etherscan.io/address/0xDAfe72439F79EF746DE79f0088df83E85b25AFd2)

---

## Who it's for

Someone who provides liquidity on SaucerSwap V2 (concentrated liquidity on Hedera) and is offered an "AI-managed" position. Today they get a claim that the AI is smart. They do not get:
- a score against a dumb baseline;
- limits the AI cannot break;
- an automatic way to stop trusting it.

Hedera's own track brief names the gap: *"Most DeFi apps follow rules. We want ones that make decisions."* A decision is only worth something if you can see when it was worse than the rule.

## Why now

- **ENSv2 runs on Sepolia** (docs.ens.domains/learn/deployments, read 2026-12-05). Its per-record permissions let us give a scorer the right to write one record and nothing else.
- **Bloxchain Protocol 2.0** (`@bloxchain/sdk` 2.0.2, published 2026-12-02) gives a governed account with one-signature actions and time-locked actions on Sepolia.
- **SaucerSwap's public API** serves hourly price, volume and TVL for each V2 pool. So a decision can be scored against real market hours by anyone, with no API key.

## Evidence, stated plainly

We have no users and no mainnet funds under management. What we do have:

- **Real market data.** A 90-day replay on 2,161 real hourly candles of the mainnet USDC/HBAR pool.
  - The rule's setting and the AI's prompt were committed **before** the AI saw the test half: commit [`f1e09e0`](../../commit/f1e09e0), [`preregistration.json`](replay/data/preregistration.json).
- **Tests.** A vault contract with 25 Foundry tests (including fuzz), and 14 TypeScript unit tests.
- **A rehearsal.** The whole Sepolia flow ran on a local fork of Sepolia before the live run: the ENS name, the governed account, one allowed action, five refusals, and the time lock.
- **A public checker.** It recomputes every on-chain score from public data and needs no keys: `npm run verify`. The live page runs the same code in your browser.

Each of these reruns from the repo with one command (see [Check it yourself](#check-it-yourself)).

## Results

### Replay, 90 days of mainnet pool 9 (2026-09-07 to 2026-12-05)

Simulated $50 position. Fees come from each hour's real volume and the pool's measured concentration. Every move pays the $0.05 SaucerSwap mint fee, gas, and the swap fee on rebalancing.

| Strategy | Return | Fees | Costs | Moves | Time in range |
|---|---|---|---|---|---|
| Volatility rule (k=2, re-centre at half range) | −89.8% | $22.78 | $31.19 | 188 | 94.5% |
| Fixed ±2% | −81.4% | $28.98 | $20.08 | 116 | 84.7% |
| Fixed ±5% | −58.2% | $18.14 | $6.95 | 39 | 94.8% |
| Fixed ±15% | −42.8% | $8.27 | $1.64 | 9 | 98.8% |
| Hold 50/50 | −24.4% | | | | |

HBAR fell 48.7% over this span ($0.0828 to $0.0425). Every liquidity strategy lost to simply holding. Wider, lazier ranges lost least. Small positions are hit hardest, because each move has a fixed cost.

That is why the bar is not a weak rule. We picked the best of 10 rule settings on the first half: k=6, re-centre only when out of range, −11.8% on the first half against −52.5% for the worst setting. That rule is what the AI faces on the second half. Source: [`replay/data/preregistration.json`](replay/data/preregistration.json).

### AI vs that rule, second half (2026-10-22 to 2026-12-05): the AI lost

Same simulator, same $50, 267 four-hour windows that neither side was tuned on. Model `openai/gpt-oss-120b` on Groq, temperature 0, prompt hash `df324fd4…` as registered.

| Strategy | Return | Fees | Costs | Moves | Time in range |
|---|---|---|---|---|---|
| AI alone | −57.6% | $5.00 | $7.69 | 45 | 84.3% |
| Rule (k=6, out of range) | −40.0% | $4.96 | $2.80 | 16 | 96.8% |
| **trikal vault (AI, handed to the rule when it trails)** | **−42.3%** | $4.81 | $3.66 | 21 | 73.7% |
| Hold 50/50 | −24.7% | | | | |

- **AI minus rule: −12.86 bps per window, 95% interval −18.78 to −7.47.** The interval is below zero, so the rule was better. Source: [`replay/data/result.json`](replay/data/result.json).
- They disagreed in 104 windows. The AI did better in 34 of them.
- Why it lost: it moved 45 times against the rule's 16. Its fees were about the same ($5.00 against $4.96), so the extra $4.88 of move costs was the gap.
- 3 of 267 answers were invalid: two had no JSON, one said "keep" with no position open. Code kept the current position, or used the rule's range when none was open.
- Every model answer, with its reason, is in [`replay/data/ai-openai_gpt-oss-120b-df324fd4.jsonl`](replay/data/ai-openai_gpt-oss-120b-df324fd4.jsonl), keyed by window.

**This is the case trikal is built for.** The vault does not have to trust the AI. It follows the AI only while the AI's last 6 scored windows are not behind the rule's. Replaying that handover over the same windows:

- **Vault minus rule: −1.36 bps per window, 95% interval −6.77 to +2.61** (no clear difference).
- **Vault minus AI alone: +11.50 bps per window, interval +4.83 to +17.76.**
- The AI kept control for 82 of 267 windows. Control changed hands 43 times.

The vault replay was not registered in advance. Its one setting, 6 windows, was fixed in [`agent/src/config.ts`](agent/src/config.ts) (commit [`d64c474`](../../commit/d64c474)) before the AI test ran. Script: [`replay/src/vault.ts`](replay/src/vault.ts), output [`replay/data/vault-replay.json`](replay/data/vault-replay.json).

### Live run on Hedera testnet

Running since 2026-12-05. The agent decides every 4 hours (UTC 00, 04, 08, …) and the scorer settles each window after it ends. The first decision ([proposal](https://hashscan.io/testnet/transaction/0xb1691b87e358f46888006cbbc0a8af6ae56d0b3f91a2138f7174d641cc50db9f), [execution](https://hashscan.io/testnet/transaction/0x1b38c1f788c0acd2b165e02dd85579e59c66e6d62e344ed1ade1e70b04b8ace6)) opened the vault's first position. Live counts are on the [live page](https://trikal.aexiz.in/), read from the chain, not from this file. TODO(live): final counts at submission.

### Break tests

Live on Sepolia, 2026-12-05. Every refused attempt was mined, so the refusal is on-chain:

| Attempt | Result | Transaction |
|---|---|---|
| Scorer writes `trikal.score` through the governed account | allowed, `COMPLETED` | [0x4a24…](https://sepolia.etherscan.io/tx/0x4a24795ad78091beec652835a782cdeb7917459303c4bc433407fa0d092c471f) |
| Agent asks the governed account to change its own limits | refused, `NoPermission(agent)` | [0xb857…](https://sepolia.etherscan.io/tx/0xb85763a84536bea4fe47aad2371eab9d03c4f8d92d139959c3552f03a3ac6b7d) |
| Scorer points its one allowed call at another contract | refused, `TargetNotWhitelisted(target, setScore)` | [0x594a…](https://sepolia.etherscan.io/tx/0x594ab8b4ee1d3c6778e50dff1e25e0127f1c324d51e5212770a436c4c641af9f) |
| Agent writes `trikal.mandate` straight to the ENS resolver | refused, `EACUnauthorizedAccountRoles(keccak256("trikal.mandate"), ROLE_SET_TEXT, agent)` | [0x9047…](https://sepolia.etherscan.io/tx/0x90471c7db2b039ff3cd9dff02565d853fa92dd3686746a616c16eb871548891e) |
| Owner approves a mandate change before the 1-day lock ends | refused, `BeforeReleaseTime(release, now)` | [0x99df…](https://sepolia.etherscan.io/tx/0x99df8d784b77bcbc822f9eb25548db2bb733d3723815d35ebb0ba2b7b348af45) |
| Owner cancels that request | cancelled | [0xe993…](https://sepolia.etherscan.io/tx/0xe99383f363129a345eee0c1e520679967ecc8fb81e6f98a6a43ac2b61eb9025e) |
| Owner requests a real change (max range ±10% → ±8%) | pending until 2026-12-06 14:31 UTC | [0x4a3a…](https://sepolia.etherscan.io/tx/0x4a3a1b32d249cb4969a08bc8a36c480580a35132af8b7bf1b568f187c4466d04) |
| On Hedera: the agent key proposes a range wider than the vault allows (±12.41% against ±11.07%) | refused by the vault, reason `too wide`, recorded on-chain and in the decision log as a labelled test | [0xf6b0…](https://hashscan.io/testnet/transaction/0xf6b056481e2e96f43da84ba53e1dff9aa00d1e009a2879dce2e29e0705b032a6) |
| On Hedera: the agent key proposes a range narrower than the vault allows (±0.3% against ±0.6%) | refused, reason `too narrow` | [0x6af4…](https://hashscan.io/testnet/transaction/0x6af4fa6390be1043af1a5c08d1bfc950b61898392a42d25ac7e1a0bab277bc88) |
| Owner approves after the lock | TODO(live) | |

Rehearsed only on a local fork, not yet live: the owner renounces resolver admin, after which its own writes are refused (`EACUnauthorizedAccountRoles`). On the fork, the approve after one day completed and the new mandate read back through the Universal Resolver.

On the Hedera side, the vault's own tests cover each refusal: too wide, too narrow, off tick spacing, price at the edge, stale proposal, cooldown, daily cap, paused, rule mode, mint-fee cap, and every role boundary. See [`contracts/test/TrikalVault.t.sol`](contracts/test/TrikalVault.t.sol).

## What it does

**Every 4 hours:**
1. The agent reads the last 8 days of the real USDC/HBAR market from SaucerSwap's API.
2. A volatility rule picks a range, and the AI picks one too. The AI sees what the rule ignores: trend, volume against its average, hour and weekday, and the cost of moving. It answers in strict JSON with a reason. Code checks the answer.
3. The vault follows the AI in **AI mode**, or the rule in **RULE mode**.
   - The agent **proposes** on-chain with the rule's range recorded beside its own, waits 60 seconds, then **executes**.
   - The contract re-checks the owner's limits at execution. Anything outside them is refused and recorded with a reason code. It is never executed.
4. Every decision and outcome goes to an HCS topic. Each message carries the hash of the one before.
5. The scorer replays both logged choices over the same real hours and posts the result with `settle()`. When the AI's recent windows sum below the rule's, the vault switches to RULE mode by itself. It switches back when the AI's shadow choices catch up.

**Hedera: the AI proposes, the contract decides.** See [`contracts/src/TrikalVault.sol`](contracts/src/TrikalVault.sol).
- `propose` never reverts on a limit. It stores a refusal with a reason, so refusals are visible history.
- `execute` re-checks every limit after the delay, then exits the old position and mints the new one through SaucerSwap V2's NonfungiblePositionManager, paying the HBAR mint fee.
- `settle` records each window's score and evidence hash, and flips the mode.
- The agent key cannot withdraw, change limits or post scores. The owner can always withdraw everything.

**ENS: identity, mandate and score, each with its own writer.** See [`agent/src/ens.ts`](agent/src/ens.ts).
- `trikal.eth` on Sepolia ENSv2 holds the agent's limits in `trikal.mandate`. The agent reads them every window through the Universal Resolver ([`agent/src/ensread.ts`](agent/src/ensread.ts)).
- The live page finds the vault and the log from the same name. The name is the only value it has built in.
- ENSv2 per-record roles:
  - `trikal.score` can be written only by the score writer;
  - `trikal.mandate` can be written only by the governed account;
  - the owner renounces root admin after setup.
- Also set: ENSIP-26 `agent-context` and `agent-endpoint[web]`; ENSIP-25 link to an ERC-8004 identity entry; ENSIP-28 `accounts[296]` and `accounts[11155111]` with the agent's signed consent; ENSIP-31 `payment-preference`.

**Bloxchain: who may change what.** See [`agent/src/governed.ts`](agent/src/governed.ts).
- A governed account (official BasicFactory, 1-day time lock) holds the write rights.
- The scorer role may call one function on one contract, [`TrikalScoreWriter`](contracts/src/TrikalScoreWriter.sol), with one signature submitted by the broadcaster.
- The agent role is granted nothing.
- The owner may change the mandate only through the time lock: request, wait, then approve or cancel.

## The differentiator

| | [Glasshouse](https://github.com/vijaygopalbalasa/glasshouse) (read from its ENS records on Sepolia, 2026-12-05) | trikal |
|---|---|---|
| Limits enforced by a contract | yes | yes, re-checked at execution after a delay |
| Every decision logged on HCS | yes | yes, hash-chained, checked by `npm run verify` |
| Scored against a baseline, on-chain | no | yes, per window, with an evidence hash |
| Loses control when it is worse | no | yes, the vault accepts only the rule's ranges |
| Replay registered before the AI ran | no | yes, commit `f1e09e0` |
| Market | trades HBAR/USDC | manages a concentrated liquidity position |

Glasshouse has things we don't: a paid signal over x402, an MCP endpoint and an agent fleet.

## How it uses Hedera

- **SaucerSwap V2 through the EVM.** The vault calls `mint`, `decreaseLiquidity`, `collect` and `refundETH` on the NonfungiblePositionManager, and pays the mint fee in HBAR (`TrikalVault.sol`, `_mint` and `_exitPosition`).
- **HTS precompile `0x167`.** The vault associates USDC, WHBAR and the LP NFT itself (`associate`).
- **HCS.** A topic with a submit key, one message per decision and outcome, chained by hash ([`agent/src/hcs.ts`](agent/src/hcs.ts)).
- **Mirror node.** The verifier and the live page read the topic, the vault's events and the vault's state through `/api/v1/contracts/call`, with no RPC key ([`agent/src/scoring.ts`](agent/src/scoring.ts), [`web/src/main.ts`](web/src/main.ts)).

## Check it yourself

```bash
git clone https://github.com/Antxnrx/trikal.eth && cd trikal.eth && npm ci
npm test                  # 14 TypeScript tests + 25 Foundry tests
npm run replay            # baseline table above, from replay/data/pool9-hourly.json
npm run verify            # hash chain, decisions vs vault, every score recomputed (no keys)
```

| Resource | Where |
|---|---|
| Live page | https://trikal.aexiz.in/ |
| Demo video | TODO(live) |
| Pre-registration | [`replay/data/preregistration.json`](replay/data/preregistration.json), commit `f1e09e0` |
| Replay data (sha256 `0781d3db…`) | [`replay/data/pool9-hourly.json`](replay/data/pool9-hourly.json) |
| Vault (Hedera testnet) | [`0x6696…68BD`](https://hashscan.io/testnet/contract/0x6696004bb694789973a5316aed3A37f8197A68BD) (account 0.0.11747450) |
| Decision log (HCS) | topic [`0.0.11747455`](https://hashscan.io/testnet/topic/0.0.11747455) |
| trikal.eth (Sepolia ENSv2) | resolver [`0x59c4…2236`](https://sepolia.etherscan.io/address/0x59c4aB0677AFFF0d1ea724ADf49c2a49b9C72236), score writer [`0x9c1b…50e1`](https://sepolia.etherscan.io/address/0x9c1b609d077b869b4e125bfb323954613d0b50e1), records: `npx tsx agent/src/ens.ts read` |
| Bloxchain account and transactions | [`0xDAfe…AFd2`](https://sepolia.etherscan.io/address/0xDAfe72439F79EF746DE79f0088df83E85b25AFd2), all transactions in [`deployments/governed.json`](deployments/governed.json) |
| Bloxchain feedback | [`FEEDBACK.md`](FEEDBACK.md) |

## What doesn't work yet

- **Testnet only.** The live vault runs on Hedera testnet. The testnet pool does not track the market, so the agent applies the chosen width and skew around the testnet pool's own price. Scores are computed on the real mainnet market data.
- **Scores are simulated.** Real fees on the testnet pool would be noise, so each window is scored by replaying both choices through the same simulator as the replay. The simulator estimates fees from pool-wide volume and measured concentration. It does not see individual swaps.
- **No internal swap.** The vault mints with whatever mix of USDC and HBAR it holds. After a trend, part of the capital can sit idle until the mix is rebalanced. The simulator assumes a rebalance at the swap fee.
- **The scorer is trusted to post.** Anyone can recompute and check its numbers, but only its key posts them on-chain.
- **The time lock is a day.** That is Bloxchain's minimum on the official template, so the demo shows a pending change and its early-approve refusal.
- **The ENSIPs used (25, 26, 28, 31) are drafts.** Their key formats could change.

## Built during the hackathon

All of trikal's code was written on 2026-12-05 and 2026-12-06. The repository's first two commits are an earlier HCS prototype by the same team, which we removed in [`83da635`](../../commit/83da635).

Third-party code: forge-std, ethers, viem, @hashgraph/sdk, @bloxchain/sdk and @bloxchain/contracts. Interfaces for SaucerSwap V2 were written from its published contracts.

## Team

| Name | GitHub |
|---|---|
| Anton | [@Antxnrx](https://github.com/Antxnrx) |
| Megh Vyas | [@MeghVyas3132](https://github.com/MeghVyas3132) |
