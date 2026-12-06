# trikal

> **Judging? Start here:** the [two-minute judge guide](docs/JUDGE_GUIDE.md), or go straight to [try it live](https://trikal.aexiz.in/#try), no wallet needed.

> **Live since 12:07 UTC on 6 December 2026 (5:37 PM IST), on a new vault.** It is scored every 4 hours from **17:00 UTC (10:30 PM IST) on 6 December**: a round is scored only once its 4 hours of market data are complete, so before that time the scoreboard is empty by design. Decisions, reasons and the vault's moves are already on-chain.

[![CI](https://github.com/MeghVyas3132/Trikal.eth/actions/workflows/ci.yml/badge.svg)](https://github.com/MeghVyas3132/Trikal.eth/actions/workflows/ci.yml)

> On 28 September 2026, at 09:00 UTC, HBAR rose 11% against USDC in one hour ([data](replay/data/pool9-hourly.json)). A liquidity range set an hour earlier was suddenly out of range and earning nothing. Re-centre now and pay to lock the move in, or wait for it to come back? **In trikal, AI agents make that call.** Every 4 hours, two AI agents read the live SaucerSwap pool and decide whether moving the liquidity band will earn more in fees than the 30 bps the move costs, and where to put it, and they write down why. A vault contract on Hedera executes the call of whichever player has the better public record, within the owner's limits. The third player is a simple volatility rule, which holds the money first: **an AI takes over only by proving, on-chain, that its calls are better.** Every decision, reason and score is public and checkable.

[Live page](https://trikal.aexiz.in/) · demo video: on the ETHGlobal project page · [arena vault on HashScan](https://hashscan.io/testnet/contract/0xa1cef9c996f0dFeC5a7b607A0af5dC9FddD2c6Ad) · [decision log on HCS](https://hashscan.io/testnet/topic/0.0.11761937) · agents `rule.trikal.eth`, `v1.trikal.eth`, `v2.trikal.eth`, each an ERC-8004 identity on Hedera (#371, #372, #373) · [governed account](https://sepolia.etherscan.io/address/0xDAfe72439F79EF746DE79f0088df83E85b25AFd2)

> **An AI decision, executed on Hedera.** In the **v1 sleeve**, a second, small vault that v1 manages directly under the same on-chain limits, v1 chose a ±3% band skewed 30% upward: *"price rose 2.27% in 4h with volume 15% above avg, so a narrow, upward-skewed range should earn fees >30 bps move cost"*. The vault checked it against the owner's limits, waited the 60-second delay, re-checked the price and minted the position: [propose](https://hashscan.io/testnet/transaction/0x135931a61acda549a9908ddc2b8ebba7a718e99366a727da393352904d598fcf) → [execute](https://hashscan.io/testnet/transaction/0xa0013239cc9f0c547ed526626a3f8319c228433bc40c3c74df5ddc09595457db) (6 Dec, 15:37 UTC). The decision is on its own HCS topic [0.0.11764590](https://hashscan.io/testnet/topic/0.0.11764590). The main arena still hands its money to an AI only on merit. Code: [`agent/src/sleeve.ts`](agent/src/sleeve.ts).

---

## What you see on the live page

[trikal.aexiz.in](https://trikal.aexiz.in/) opens on the live HBAR price, the band the money sits in, and a clock showing who holds the money. Below that, a "Start here" guide, a "Try it yourself" section, and the latest decision, taken straight from the chain:

- **What the agents saw:** HBAR's change over 4 and 24 hours, volatility, volume against its average, where the price sits in the range, what a move costs, and the fees expected over the next 4 hours if the agent moves or waits.
- **What each strategy chose, and why,** in its own words. From the arena's first decision, v1: *"4h price rose 0.67% with high volume, but expected extra fees over next window are below the 30 bps move cost"*.
- **What the vault did:** it proposed the leader's range, waited 60 seconds, re-checked the owner's limits and moved the liquidity, or refused and recorded why.
- **The score** for each strategy once the window closes, recomputed in your browser from public market data.

## Who it's for

Someone who provides liquidity on SaucerSwap V2 (concentrated liquidity on Hedera) and is offered an "AI-managed" position. Today they get a claim that the AI is smart. They do not get:
- a score against a dumb baseline;
- limits the AI cannot break;
- an automatic way to stop trusting it.

Hedera's own track brief names the gap: *"Most DeFi apps follow rules. We want ones that make decisions."* A decision is worth something only if you can see when it was worse than the rule, and the money moves accordingly.

## Why now

- **LLMs trading real money mostly lose, and fees are why.** In Nof1's Alpha Arena (October to November 2025), six models each traded $10,000. Most finished in the red, and Nof1 attributed much of it to over-trading ([Decrypt](https://decrypt.co/345006/ai-crypto-trading-showdown-deepseek-grok-winning-gemini-implodes), [Forklog](https://forklog.com/en/four-out-of-six-ai-models-suffer-losses-in-trading-tournament/)). Our own first test found the same failure (below). Alpha Arena is a leaderboard; nothing in it moves money away from a losing model.
- **ENSv2 runs on Sepolia** (docs.ens.domains/learn/deployments, read 2026-12-05). Its per-record permissions let us give a scorer the right to write one record and nothing else, and resolver-only subnames give each agent its own name.
- **ERC-8004 is deployed on Hedera testnet** at the same address as on Sepolia (`0x8004A818…`, contract 0.0.7919997; checked by `eth_getCode` on 2026-12-05). Each agent has an identity on the chain it trades on.
- **Bloxchain Protocol 2.0** (`@bloxchain/sdk` 2.0.2, published 2026-12-02) gives a governed account with one-signature actions and time-locked actions on Sepolia.

## Evidence, stated plainly

We have no users and no mainnet funds under management. What we do have:

- **Three tests registered before the AI saw the data.** Test 1: commit [`f1e09e0`](../../commit/f1e09e0). Test 2: commit [`5c6c5d9`](../../commit/5c6c5d9), on 90 days no version was built or tuned on. Test 3: commit [`715303f`](../../commit/715303f), the fixed arena on 90 more unseen days.
- **The tests changed what we run.** Test 2 found that our own arena lost to the rule by switching leaders on noise. We registered a fix, test 3 passed its registered deploy rule, and the fixed arena replaced the first one on 2026-12-06.
- **A live arena on Hedera testnet,** with every decision on-chain and on HCS, and three on-chain refusals in the first arena vault.
- **An AI decision executed on Hedera:** in the v1 sleeve, v1 chose a ±3% band skewed upward and a second vault minted it under the same limits ([execute](https://hashscan.io/testnet/transaction/0xa0013239cc9f0c547ed526626a3f8319c228433bc40c3c74df5ddc09595457db), 6 Dec 15:37 UTC).
- **Tests.** 62 Foundry tests (the arena, the first vault and the score writer, including fuzz tests; one checks that the contract picks the same leader as test 3's simulator) and 23 TypeScript tests. CI runs them on every push, re-runs tests 1, 2 and 3 from the saved model answers and fails if a result differs by one byte, and checks the live deployment every 6 hours.
- **A public checker** that needs no keys: `npm run verify`. The live page runs the same code in your browser.

## Results

### Test 1: v1, the AI that picks its own range, lost to the rule

The rule's setting was picked as the best of 10 on the first half of 90 days of mainnet pool 9 (k=6, re-centre only when out of range). The AI faced it on the second half, 2026-10-22 to 2026-12-05: 267 four-hour windows neither side was tuned on. Simulated $50 position; fees from each hour's real volume; every move pays the $0.05 mint fee, gas and the swap fee. Model `openai/gpt-oss-120b` on Groq, temperature 0, prompt hash `df324fd4…` as registered.

| Strategy | Return | Fees | Costs | Moves | Time in range |
|---|---|---|---|---|---|
| v1 alone | −57.6% | $5.00 | $7.69 | 45 | 84.3% |
| Rule (k=6, out of range) | −40.0% | $4.96 | $2.80 | 16 | 96.8% |
| Vault that hands v1's money to the rule when v1 trails | −42.3% | $4.81 | $3.66 | 21 | 73.7% |
| Hold 50/50 | −24.7% | | | | |

- **v1 minus rule: −12.86 bps per window, 95% interval −18.78 to −7.47.** The whole interval is below zero. Source: [`replay/data/result.json`](replay/data/result.json).
- They disagreed in 104 windows; v1 did better in 34. When v1 waited while the rule moved, it came out ahead (32 of 60, +93 bps in total). When it picked its own range, it did better in 2 of 44.
- Why it lost: 45 moves against the rule's 16, for about the same fees ($5.00 against $4.96). HBAR fell 48.7% over the full 90 days, so every liquidity strategy lost to simply holding.
- Every answer, with its reason, is in [`replay/data/ai-openai_gpt-oss-120b-df324fd4.jsonl`](replay/data/ai-openai_gpt-oss-120b-df324fd4.jsonl).
- A vault that follows v1 only while its last 6 windows are not behind the rule's ended level with the rule (−1.36 bps per window, interval −6.77 to +2.61) and +11.50 ahead of v1 alone (interval +4.83 to +17.76). That replay was not registered in advance; its one setting was ([`replay/data/vault-replay.json`](replay/data/vault-replay.json)).

### Test 2: v2, the arena, and v1 again, on 90 untouched days

v2 was built from what test 1 showed: **the rule decides the range, and the model decides only when to re-centre** ([`agent/src/timing.ts`](agent/src/timing.ts)). It must state, in basis points, what moving gains over waiting, and name the numbers it weighed. Because its design came from test 1's data, it is tested only on data no version has seen.

Registered in [`replay/data/preregistration-v2.json`](replay/data/preregistration-v2.json) and committed ([`5c6c5d9`](../../commit/5c6c5d9)) before any model call:
- span 2026-06-08 to 2026-09-06, just before test 1's data; data file sha256 `0873e29d…`;
- the same rule setting and simulator as test 1, not re-tuned;
- primary result: v2 minus rule per window, bootstrap 95% interval; v2 wins only if the whole interval is above zero;
- also v1 again, and the arena (the vault holds the leader's range; the leader is the best sum over the last 6 windows; ties keep the leader; the rule leads first).

**Result (run 2026-12-05, 539 windows, gpt-oss-120b on Groq; every answer in [`replay/data/v2-openai_gpt-oss-120b-612d613b-older.jsonl`](replay/data/v2-openai_gpt-oss-120b-612d613b-older.jsonl), summary in [`replay/data/result-v2.json`](replay/data/result-v2.json)):**

| Strategy | Return | Fees | Costs | Moves | Time in range |
|---|---|---|---|---|---|
| **v2** (the AI decides when, the rule decides the range) | **−5.7%** | $9.76 | $2.97 | 17 | 95.6% |
| Rule (k=6, out of range) | −16.3% | $9.78 | $4.68 | 27 | 97.9% |
| v1 (the AI picks its own range) | −26.5% | $12.83 | $10.81 | 63 | 89.2% |
| Arena vault (follows the best recent record) | −56.7% | $9.05 | $25.65 | 156 | 96.6% |
| Hold 50/50 | −0.6% | | | | |

- **v2 minus rule: +2.21 bps per window, 95% interval −0.29 to +4.55. Not a win by the registered rule** (the whole interval must be above zero), but the closest any AI came: the best of the three strategies, with fewer moves than the rule.
- **v1 minus rule: −2.33, interval −5.13 to +1.06.** No clear difference this time (it lost clearly in test 1).
- **The arena, as registered, lost: −12.18 bps per window against the rule (interval −14.44 to −8.61).** The lead changed hands 136 times in 539 windows, and each change cost a move: $25.65 of costs against $9.05 of fees. Following the best record over only 6 windows reacts to noise. This is the main thing this test taught us, and it applies to the live arena, which uses the same handover rule.
- The market was flat (hold −0.6%), unlike test 1's falling one, and every liquidity strategy still lost to simply holding.
- CI re-runs this test from the saved answers and fails if the result changes.

### Test 3: the arena with a sticky handover, on 90 more unseen days

Test 2's lesson, turned into a rule: **a challenger takes the money only when its sum over the last 12 windows beats the leader's by more than 100 bps (about three moves' cost), for 3 scored windows in a row.** Otherwise the leader keeps it. The setting was tuned on test 2's span only, then registered in [`replay/data/preregistration-v3.json`](replay/data/preregistration-v3.json) and committed ([`715303f`](../../commit/715303f)) before any model call, with its deploy rule: **deploy unless the whole interval against the rule is below zero.**

**Result (run 2026-12-06, span 2026-03-03 to 2026-06-01, 539 windows, gpt-oss-120b on Groq; every answer saved in `replay/data/*-oldest.jsonl`, summary in [`replay/data/result-v3.json`](replay/data/result-v3.json)):**

| Strategy | Return | Fees | Costs | Moves | Time in range |
|---|---|---|---|---|---|
| v2 | −3.8% | $6.37 | $1.22 | 7 | 77.5% |
| Rule | −9.7% | $9.52 | $3.64 | 21 | 98.9% |
| **Arena, sticky handover** | −19.3% | $8.15 | $5.41 | 31 | 92.9% |
| Arena, test 2's handover (same days) | −50.8% | $7.19 | $22.89 | 138 | 92.9% |
| v1 | −26.2% | $10.86 | $8.82 | 50 | 92.4% |
| Hold 50/50 | −0.5% | | | | |

- **Arena minus rule: −2.03 bps per window, interval −4.64 to +1.47: no clear difference.** Test 2's handover on the same days: −11.19 (−13.52 to −7.97), clearly worse. Leader changes fell from 122 to 12. **The registered rule says deploy, so we did** (below).
- **v2 minus rule: +1.31 (−1.26 to +5.31).** Ahead of the rule for the second test in a row, but again not a clear win.
- **v1 minus rule: −3.68 (−6.14 to −1.67): clearly worse,** as in test 1.
- The arena does not match v2 alone: it cannot know in advance which strategy will do best, and every handover costs a move. What the fix bought is an arena that no longer loses clearly to the rule.
- **Every strategy lost to simply holding, in all three tests.** In test 3 each one earned more in fees than it paid to move (in test 1, v1 did not); the losses come mostly from the price moving against the position (loss-versus-rebalancing), which on volatile HBAR outweighed the fees. That is normal for concentrated liquidity: about half of Uniswap v3 liquidity providers did worse than holding (Topaze Blue and Bancor, 2021). The next registered test (test 4, [`replay/data/preregistration-v4.json`](replay/data/preregistration-v4.json)) adds "hold" as a fourth competitor, so the vault can sit out when fees cannot beat volatility. It has not been run.
- CI re-runs this test from the saved answers and fails if the result changes.

### The live arena on Hedera testnet

**Now:** the sticky-handover arena, [`TrikalArena`](contracts/src/TrikalArena.sol) at `0xa1ce…c6Ad`, since 2026-12-06 12:07 UTC ([handover switched on](https://hashscan.io/testnet/transaction/0x56dcc453d468fd9fc2792414897eed9f2102a71f90c2a0f669c306497b710729), [opening move executed](https://hashscan.io/testnet/transaction/0x2bbc284dcaaf6abf99bee99a70985537dd561e36d890efbcc86542df97eae942)). Every 4 hours (UTC 00, 04, 08, …) each strategy decides for its own position, and the scorer posts every strategy's result once a window has closed. Live counts are on the [live page](https://trikal.aexiz.in/), read from the chain, not from this file.

**The first arena** (`0xeE78…7ee6`, switch on any lead over 6 windows) ran from 2026-12-05 16:22 UTC to 2026-12-06 12:05 UTC, then its money moved to the new vault ([withdrawal](https://hashscan.io/testnet/transaction/0xa6817c3c7ff4de59b6b9db9a7b64f3c01be60f19c9943ea00b9fee0454eb6ec7)). History in [`deployments/testnet-arena1.json`](deployments/testnet-arena1.json):
- 7 decisions, 6 scored windows, 3 disagreements, 2 executed moves, no change of leader: the rule managed the money throughout. Final 6-window sums: rule −298.41 bps, v2 −298.41, v1 −388.50; holding would have made +539.79 (HBAR rallied).
- **Decision #5, the first disagreement** ([proposal](https://hashscan.io/testnet/transaction/0x16d27dc3e95fc1bc75395ed8b5ffc08c915ef80ca714accae82eb42417568125)): v1 wanted to move ("price near upper bound": it was at 40% of the range). v2 waited: *"feeBps4hIfMove equals feeBps4hIfWait (16.3), so moving adds no extra fees but costs 30 bps"*. Scored: v2 +168.12, v1 +102.82.
- **Decision #6:** HBAR rose 16% in 4 hours and left the range; all three moved and the vault executed ([execution](https://hashscan.io/testnet/transaction/0x08760f415aee009fbf07e72e7b4dc2d9091a3dc0c0b527ac6fc8c9dc9ba93dda)).
- **Decision #7:** v1 moved early and was right this time (−150.37 against −218.85).
- The first vault before it (two-way, AI against rule) is kept as history in [`deployments/testnet-v1.json`](deployments/testnet-v1.json).

### Break tests

Every refused attempt was mined, so the refusal is on-chain.

**On Hedera, in the arena vault.** Each attempt is also in the decision log, marked as a test, so the checker still matches every proposal:

| Attempt | Result | Transaction |
|---|---|---|
| v2 tries to move the money while the rule leads | refused, `not the leader` | [0xad23…](https://hashscan.io/testnet/transaction/0xad23f31817de2749373cc91b2af43406c55aa081b4ecfa40bf3c54cb58c87824) |
| The leader proposes a range wider than the owner allows (±12.41% against ±11.07%) | refused, `too wide` | [0x3f89…](https://hashscan.io/testnet/transaction/0x3f8978add23cbcefd896f3e1fddf3e92ea20b28ddca93c5a4a62cdef90e1043f) |
| The leader proposes a range narrower than the owner allows (±0.3% against ±0.6%) | refused, `too narrow` | [0xe8af…](https://hashscan.io/testnet/transaction/0xe8af2605dcdcb25b49fdd0d4e40f4cd674cff914ba51b177eab5b7cfa7d0ea8f) |

The same two width refusals were also mined in the first vault ([0xf6b0…](https://hashscan.io/testnet/transaction/0xf6b056481e2e96f43da84ba53e1dff9aa00d1e009a2879dce2e29e0705b032a6), [0x6af4…](https://hashscan.io/testnet/transaction/0x6af4fa6390be1043af1a5c08d1bfc950b61898392a42d25ac7e1a0bab277bc88)).

**On Sepolia, around `trikal.eth` and the governed account:**

| Attempt | Result | Transaction |
|---|---|---|
| Scorer writes `trikal.score` through the governed account | allowed, `COMPLETED` | [0x4a24…](https://sepolia.etherscan.io/tx/0x4a24795ad78091beec652835a782cdeb7917459303c4bc433407fa0d092c471f) |
| Agent asks the governed account to change its own limits | refused, `NoPermission(agent)` | [0xb857…](https://sepolia.etherscan.io/tx/0xb85763a84536bea4fe47aad2371eab9d03c4f8d92d139959c3552f03a3ac6b7d) |
| Scorer points its one allowed call at another contract | refused, `TargetNotWhitelisted(target, setScore)` | [0x594a…](https://sepolia.etherscan.io/tx/0x594ab8b4ee1d3c6778e50dff1e25e0127f1c324d51e5212770a436c4c641af9f) |
| Agent writes `trikal.mandate` straight to the ENS resolver | refused, `EACUnauthorizedAccountRoles(keccak256("trikal.mandate"), ROLE_SET_TEXT, agent)` | [0x9047…](https://sepolia.etherscan.io/tx/0x90471c7db2b039ff3cd9dff02565d853fa92dd3686746a616c16eb871548891e) |
| Owner approves a mandate change before the 1-day lock ends | refused, `BeforeReleaseTime(release, now)` | [0x99df…](https://sepolia.etherscan.io/tx/0x99df8d784b77bcbc822f9eb25548db2bb733d3723815d35ebb0ba2b7b348af45) |
| Owner cancels that request | cancelled | [0xe993…](https://sepolia.etherscan.io/tx/0xe99383f363129a345eee0c1e520679967ecc8fb81e6f98a6a43ac2b61eb9025e) |
| Owner requests a real change (max range ±10% → ±8%) | time-locked; released 2026-12-06 14:31 UTC | [0x4a3a…](https://sepolia.etherscan.io/tx/0x4a3a1b32d249cb4969a08bc8a36c480580a35132af8b7bf1b568f187c4466d04) |
| Owner approves after the lock | allowed, `COMPLETED` | [0xa6a6…](https://sepolia.etherscan.io/tx/0xa6a64eed435ba58e6e495e28608f6a17d9db9386e665d7203694be3542d58706) |

The contract tests cover every other refusal: off tick spacing, price at the edge, stale proposal, cooldown, daily cap, paused, rule mode, a lead change during the delay, mint-fee cap, and every role boundary ([`contracts/test/TrikalArena.t.sol`](contracts/test/TrikalArena.t.sol)).

## What it does

**Every 4 hours:**
1. The agent reads the last 8 days of the real USDC/HBAR market (mainnet pool 9) from SaucerSwap's API.
2. Three strategies decide, each for its own position ("shadow"):
   - **the rule** re-centres when the price leaves its range, with a width set by recent volatility;
   - **v1**, an LLM, picks its own range: how wide, and where to centre it;
   - **v2**, an LLM, decides only whether to re-centre now on the rule's range, or wait.
   Answers are strict JSON with a reason. Code checks them; an unusable answer falls back to a safe choice and is recorded as such.
3. The vault holds **the leader's** range. The agent proposes on-chain for the leader, waits 60 seconds, then executes. The contract re-checks the owner's limits and the leader at execution.
4. Every strategy's choice, its reason, what the AI agents saw and the vault's action go to an HCS topic. Each message carries the hash of the one before.
5. After the window, the scorer replays each strategy's logged choices over the same real hours and posts all of them with `settle()`. The vault picks the leader with a **sticky handover** (test 3): a challenger takes the money only when its sum over the last 12 windows beats the leader's by more than 100 bps, 3 scored windows in a row. Ties and smaller leads keep the leader, and the rule leads first, so an AI gets the money only by clearly out-scoring it. (The first arena switched on any lead over 6 windows; test 2 showed that loses to churn.)

**Hedera: agents propose, the contract decides.** See [`contracts/src/TrikalArena.sol`](contracts/src/TrikalArena.sol).
- `propose(strategy, …)` never reverts on a limit. A proposal for anyone but the leader, or outside the limits, is stored as refused with a reason code.
- `execute` re-checks every limit and the leader after the delay, then exits the old position and mints the new one through SaucerSwap V2's NonfungiblePositionManager, paying the HBAR mint fee.
- `settle` records every strategy's window score and an evidence hash, and updates the leader.
- The agent key cannot withdraw, change limits or post scores. The owner can always withdraw everything.

**ENS: one name for the arena, one per agent.** See [`agent/src/ens.ts`](agent/src/ens.ts).
- `trikal.eth` on Sepolia ENSv2 holds the owner's limits in `trikal.mandate`. The agent reads them every window through the Universal Resolver ([`agent/src/ensread.ts`](agent/src/ensread.ts)).
- The live page finds the vault and the log from the same name. The name is the only value it has built in.
- `rule.trikal.eth`, `v1.trikal.eth` and `v2.trikal.eth` are resolver-only subnames. Each links (ENSIP-25) to the agent's ERC-8004 identity on Hedera testnet: #371, #372 and #373 ([registrations](https://hashscan.io/testnet/transaction/0x8b2306c37ce322cd14141b1ca23f38aab1e0ec713730e14c02afdbf792cb25ce)), with a public registration file at `trikal.aexiz.in/agents/<id>.json`.
- ENSv2 per-record roles: `trikal.score` can be written only by the score writer, and `trikal.mandate` only by the governed account.
- Each agent name carries its own live `trikal.score`, written after every window by that name's own score writer, which only the governed account can call (for example [v2.trikal.eth](https://sepolia.etherscan.io/tx/0x79fb2959a2614f8b9400f39308ad9242b84c069474b9a24795dab967798ee4d1)).
- **Ask it over MCP:** `agent-endpoint[mcp]` on `trikal.eth` points to https://trikal.aexiz.in/mcp, a read-only MCP server ([`agent/src/mcp.ts`](agent/src/mcp.ts)) with four tools: `who_manages_the_money`, `latest_decisions` (each agent's reasons), `scores` and `agents`. Like the page, it finds the vault and the log through `trikal.eth`; it holds no key.
- **The fleet is a subtree, and the arena is its selection step.** Money flows to the agent with the proven record and away from the rest; v2 was built from v1's recorded failures. Pruning and respawning names automatically is the next step, not built yet.
- Also set: ENSIP-26 `agent-context`, `agent-endpoint[web]` and `agent-endpoint[mcp]`; ENSIP-28 `accounts[296]` and `accounts[11155111]` with the agent's signed consent; ENSIP-31 `payment-preference`.

**Bloxchain: who may change what.** See [`agent/src/governed.ts`](agent/src/governed.ts) and [`FEEDBACK.md`](FEEDBACK.md).
- A governed account (official BasicFactory, 1-day time lock) holds the write rights.
- The scorer role may call one function, `setScore`, on four whitelisted [`TrikalScoreWriter`](contracts/src/TrikalScoreWriter.sol) contracts (one for `trikal.eth`, one per agent name), with one signature submitted by the broadcaster. Each writer can write only its own name's `trikal.score`.
- The agent role is granted nothing.
- The owner may change the mandate only through the time lock: request, wait, then approve or cancel.

## How it compares

| | Alpha Arena (Nof1, 2025) | [Glasshouse](https://github.com/vijaygopalbalasa/glasshouse) (read from its ENS records, 2026-12-05) | trikal |
|---|---|---|---|
| AI decisions with real consequences | real money, one model per account | yes | testnet money; the leader manages it |
| Compared with a simple baseline | no, models against each other | no | yes, a volatility rule, and holding |
| Money moves away from a losing model | no | no | yes, to the best recent record; the rule is the floor |
| Evaluation registered before the data | not that we found | no | yes, two tests |
| Anyone can recompute the scores | not that we found | no | yes, in the browser and in CI |
| Limits enforced by a contract | not that we found | yes | yes, re-checked after a delay |
| Agent identity | names on a leaderboard | ENS | ENS name per agent + ERC-8004 on Hedera |

Alpha Arena has real money and frontier models at scale; Glasshouse has a paid signal over x402, an MCP endpoint and an agent fleet. We have neither.

## How it uses Hedera

- **SaucerSwap V2 through the EVM.** The vault calls `mint`, `decreaseLiquidity`, `collect` and `refundETH` on the NonfungiblePositionManager and pays the mint fee in HBAR (`_mint`, `_exitPosition`).
- **HTS precompile `0x167`.** The vault associates USDC, WHBAR and the LP NFT itself (`associate`).
- **HCS.** A topic with a submit key; one message per decision and per outcome, chained by hash. A decision with three agents' reasons can exceed one 1,024-byte chunk; it is sent in chunks and reassembled by every reader ([`agent/src/hcs.ts`](agent/src/hcs.ts), [`agent/src/scoring.ts`](agent/src/scoring.ts)).
- **An AI acting directly.** The v1 sleeve ([`agent/src/sleeve.ts`](agent/src/sleeve.ts)) is a second, small TrikalArena vault that executes v1's own range choice, logged first to its own HCS topic `0.0.11764590` ([execute](https://hashscan.io/testnet/transaction/0xa0013239cc9f0c547ed526626a3f8319c228433bc40c3c74df5ddc09595457db)).
- **ERC-8004 on Hedera.** Each strategy is an agent in the IdentityRegistry on Hedera testnet ([`agent/src/identities.ts`](agent/src/identities.ts)).
- **Mirror node.** The checker and the live page read the topic, the vault's events and its state through `/api/v1/contracts/call`, with no RPC key.

## Feedback for Hedera

What worked well:
- **The mirror node answers browsers.** CORS on `/api/v1/contracts/call`, topic messages and contract logs let the live page verify everything client-side, with no server and no key.
- **HCS submit keys and chunking.** A private writer and a public, ordered, timestamped log took a few lines with `@hashgraph/sdk`; `setMaxChunks` handled long messages.
- **Contracts can associate their own tokens** through the HTS precompile, so the vault needed no off-chain setup step beyond one call.
- **ERC-8004 at its usual address on Hedera testnet,** so the same registration code ran on both chains.

What would have saved us hours (each one we hit):
1. **Gas is billed at no less than 80% of the gas limit.** A fixed safe limit wasted HBAR on every call; we switched to `estimateGas` plus 20%. A warning in the JSON-RPC relay docs, or billing actual gas, would help.
2. **Associating a token from a contract costs about 705k gas** (measured). Our first deploy ran out of gas associating three tokens under a 2M limit. A documented cost per association would have prevented it.
3. **Hedera cannot be forked locally** with anvil because of the HTS precompile. We rehearsed everything on Sepolia with a fork, but the Hedera vault could only be tested on testnet. A light fork mode would help.
4. **Value units differ** between the JSON-RPC relay (18 decimals, weibar) and `msg.value` inside a contract (8 decimals, tinybar). Easy to get wrong for a mint fee.
5. **The testnet SaucerSwap pool does not track the market.** Our 40 HBAR bought 70.4 USDC there. We kept the agents on real mainnet data and mapped their ranges onto the testnet pool; a testnet pool anchored to an oracle price would make testnet agents realistic.

## Check it yourself

```bash
git clone https://github.com/MeghVyas3132/Trikal.eth && cd Trikal.eth && npm ci
npm test                                          # 23 TypeScript + 62 Foundry tests
npx tsx replay/src/compare.ts --test --offline    # test 1 again, from the saved answers, no key
npm run verify                                    # hash chain, every proposal vs the vault, every score recomputed (no keys)
```

| Resource | Where |
|---|---|
| Live page | https://trikal.aexiz.in/ |
| MCP endpoint (read-only) | https://trikal.aexiz.in/mcp (listed on trikal.eth as `agent-endpoint[mcp]`) |
| Demo video | On the ETHGlobal project page (Agentic Markets) |
| Arena vault (Hedera testnet), sticky handover (test 3) | [`0xa1ce…c6Ad`](https://hashscan.io/testnet/contract/0xa1cef9c996f0dFeC5a7b607A0af5dC9FddD2c6Ad) |
| Arena decision log (HCS) | topic [`0.0.11761937`](https://hashscan.io/testnet/topic/0.0.11761937) |
| First arena (switch on any lead; retired after test 3, history) | [`0xeE78…7ee6`](https://hashscan.io/testnet/contract/0xeE78E068262F75736894C147F3a0940194eB7ee6), topic [`0.0.11748387`](https://hashscan.io/testnet/topic/0.0.11748387) |
| First vault and its log (history) | [`0x6696…68BD`](https://hashscan.io/testnet/contract/0x6696004bb694789973a5316aed3A37f8197A68BD), topic [`0.0.11747455`](https://hashscan.io/testnet/topic/0.0.11747455) |
| Agents | `rule.trikal.eth`, `v1.trikal.eth`, `v2.trikal.eth`; ERC-8004 #371, #372, #373 on Hedera testnet ([`deployments/agents.json`](deployments/agents.json)) |
| Test 1 | [`replay/data/preregistration.json`](replay/data/preregistration.json) (commit `f1e09e0`), [`replay/data/result.json`](replay/data/result.json) |
| Test 2 | [`replay/data/preregistration-v2.json`](replay/data/preregistration-v2.json) (commit `5c6c5d9`), [`replay/data/result-v2.json`](replay/data/result-v2.json) |
| Test 3 | [`replay/data/preregistration-v3.json`](replay/data/preregistration-v3.json) (commit `715303f`), [`replay/data/result-v3.json`](replay/data/result-v3.json) |
| trikal.eth (Sepolia ENSv2) | resolver [`0x59c4…2236`](https://sepolia.etherscan.io/address/0x59c4aB0677AFFF0d1ea724ADf49c2a49b9C72236), score writer [`0x9c1b…50e1`](https://sepolia.etherscan.io/address/0x9c1b609d077b869b4e125bfb323954613d0b50e1), records: `npx tsx agent/src/ens.ts read` |
| v1 sleeve (an AI decision executed) | vault [`0x6e44…DBda`](https://hashscan.io/testnet/contract/0x6e44E24846cBA316932550F89aA46F0A2507DBda), decision topic [`0.0.11764590`](https://hashscan.io/testnet/topic/0.0.11764590), [propose](https://hashscan.io/testnet/transaction/0x135931a61acda549a9908ddc2b8ebba7a718e99366a727da393352904d598fcf), [execute](https://hashscan.io/testnet/transaction/0xa0013239cc9f0c547ed526626a3f8319c228433bc40c3c74df5ddc09595457db); record in [`deployments/testnet-sleeve.json`](deployments/testnet-sleeve.json) |
| Bloxchain account and transactions | [`0xDAfe…AFd2`](https://sepolia.etherscan.io/address/0xDAfe72439F79EF746DE79f0088df83E85b25AFd2), all transactions in [`deployments/governed.json`](deployments/governed.json) |
| Bloxchain feedback | [`FEEDBACK.md`](FEEDBACK.md) |

## Run your own

```bash
cp .env.example .env        # fill OWNER_/AGENT_/SCORER_PRIVATE_KEY (three Hedera testnet ECDSA keys) and one model key (GROQ_API_KEY or OPENROUTER_API_KEY)
npm run build:contracts
TRIKAL_NETWORK=testnet npm run deploy:vault -- --new   # TrikalArena: associates its tokens, turns on the sticky handover, creates the HCS topic
TRIKAL_NETWORK=testnet npm run fund                    # swap testnet HBAR into USDC and send both to the vault
TRIKAL_NETWORK=testnet npm run agent                   # every 4 h: rule, v1 and v2 decide; the leader's choice goes to the vault; all logged on HCS
TRIKAL_NETWORK=testnet npm run score                   # after each window: replay every strategy on real data, settle() the scores on-chain
npx tsx agent/src/ens.ts setup                         # optional: trikal.eth records, agent subnames, ERC-8004 links (Sepolia)
for s in fund-roles mint configure; do npx tsx agent/src/governed.ts $s; done   # optional: the Bloxchain governed account and its roles
```

How the agent decides, step by step, and how the parts fit together (Hedera vault, HCS log, ENS names, Bloxchain account) are under "What it does" above.

## What doesn't work yet

- **No strategy beats holding yet, and no AI clearly beats the rule.** That is why the rule still manages the main vault's money (an AI decision has executed only in the small v1 sleeve). The sticky handover (test 3) fixed the first arena's churn, but it does not make the arena better than the rule; it stops it being clearly worse. "Hold" as a competitor is registered as test 4 but not run.
- **A single-owner vault, on purpose.** There are no outside deposits: no AI should manage other people's money before it has proven itself on a registered test.
- **Testnet only.** The testnet pool does not track the market, so the agents decide on real mainnet data and the vault applies the leader's range at the same offsets around the testnet pool's own price.
- **Scores are simulated.** Real fees on the testnet pool would be noise, so each window is scored by replaying each strategy's logged choices through the same simulator as the tests. The simulator estimates fees from pool-wide volume and measured concentration; it does not see individual swaps.
- **The live leader can react one window later than in the replay.** A window is scored once its last hourly candle closes, which is usually just after the next decision has been made.
- **The arena's first decision used market data one hour old.** The live agent dropped the newest complete hour (SaucerSwap stamps an hourly candle with the end of its hour); fixed before the second decision.
- **The scorer is trusted to post.** Anyone can recompute and check its numbers, but only its key posts them on-chain.
- **The agent key reports the leader's range.** The vault refuses moves for any strategy but the leader, and the checker matches every proposal to the log, but the contract cannot see which range a strategy chose: the agent key supplies both the proposal and the rule's range. A dishonest agent key could put another range under the leader's name; the log would show it.
- **A newly admitted strategy starts with no history.** `admitStrategy` counts its earlier windows as zero, so after a losing streak by everyone else it could lead after one window. No seat has been added; a fix (a minimum number of scored windows before leading) needs a new vault.
- **Two input quirks are kept as registered:** the "last 24 h / 4 h" features include one extra hour, and the JSON parser rejects answers with stray braces around the JSON (the rule's choice is used instead and logged). Changing either would change the registered tests.
- **The v1 sleeve is a separate, small vault, not a mode of the arena.** The contract has no single-AI mode, so the sleeve is the same bytecode with two seats: v1's range goes in seat 0, with itself as the reference range. Its first call adds one disclosed line to v1's input ("No position is open yet: choose the range to open"), because the registered prompt only asks keep-or-move; the system prompt and its hash are unchanged. Its decisions are not scored.
- **The roster is fixed at deploy** (three strategies; the owner can open a fourth seat with `admitStrategy`). Admission is not yet routed through the Bloxchain time lock.
- **If the model's daily quota runs out,** v1 keeps its range and v2 does what the rule would do; both are logged as "model call failed".
- **The time lock is a day.** That is Bloxchain's minimum on the official template, so the full cycle took a day to show: the request, an early approve refused, and the approval after the lock ([0xa6a6…](https://sepolia.etherscan.io/tx/0xa6a64eed435ba58e6e495e28608f6a17d9db9386e665d7203694be3542d58706)).
- **The ENSIPs used (25, 26, 28, 31) are drafts.** Their key formats could change.

## Built during the hackathon

All of trikal's code was written on 2026-12-05 and 2026-12-06. The repository's first two commits are an earlier HCS prototype by the same team, which we removed in [`83da635`](../../commit/83da635).

Third-party code: forge-std, ethers, viem, @hashgraph/sdk, @bloxchain/sdk and @bloxchain/contracts. Interfaces for SaucerSwap V2 were written from its published contracts.

## Team

| Name | Role | GitHub |
|---|---|---|
| Megh Vyas | Smart contracts, infrastructure and product | [@MeghVyas3132](https://github.com/MeghVyas3132) |
| Anton | Full stack | [@Antxnrx](https://github.com/Antxnrx) |
| Aman Kumar | Backend | [@Aman16-07](https://github.com/Aman16-07) |
| Parth Pawar | Visual design | [@parthpawar1117](https://github.com/parthpawar1117) |
