# Facts used in the README, the site and the video

Every number shown publicly must come from this file or from live data.

| Fact | Value | Source | Read on |
|---|---|---|---|
| SaucerSwap V2 NonfungiblePositionManager (mainnet) | 0.0.4053945 | https://github.com/saucerswaplabs/docs developers/contracts.mdx | 2026-12-05 |
| SaucerSwap V2 NonfungiblePositionManager (testnet) | 0.0.1308184 | same | 2026-12-05 |
| SaucerSwap V2 Factory (mainnet / testnet) | 0.0.3946833 / 0.0.1197038 | same | 2026-12-05 |
| Mainnet USDC/HBAR V2 pool | id 9, contract 0.0.3964804, fee 1500 (0.15%), tick spacing 30 | api.saucerswap.finance/v2/pools; factory.feeAmountTickSpacing(1500) | 2026-12-05 |
| Testnet USDC/HBAR V2 pool | id 91, contract 0.0.9283328, fee 3000 | test-api.saucerswap.finance/v2/pools | 2026-12-05 |
| V2 mint fee | 5e8 tinycents ($0.05) per mint, mainnet and testnet | factory.mintFee() via hashio | 2026-12-05 |
| HBAR move over the replay span | $0.0828 -> $0.0425 (-48.7%) | replay/data/pool9-hourly.json (SaucerSwap API, pool 9 hourly) | 2026-12-05 |
| Pool 9 average daily volume / TVL (90 d) | ~$1.99M / ~$3.86M | same file | 2026-12-05 |
| Pre-registered AI test (second half) | AI minus rule -12.86 bps/4h window, 95% CI -18.78..-7.47, 267 windows; AI better in 34/104 disagreements; 3 invalid | replay/data/result.json | 2026-12-05 |
| Returns, second half | AI -57.6%, rule -40.0%, vault -42.3%, hold -24.7%; moves 45 / 16 / 21 | replay/data/result.json, replay/data/vault-replay.json | 2026-12-05 |
| Vault handover replay (not pre-registered) | vault minus rule -1.36 (CI -6.77..2.61); vault minus AI +11.50 (CI 4.83..17.76); AI in control 82/267 windows | replay/data/vault-replay.json | 2026-12-05 |
| Test 1 breakdown | v1 waited while rule moved: better in 32/60, +92.7 bps total; v1 picked its own range: better in 2/44 | replay/data/result.json disagreements (analysis 2026-12-05) | 2026-12-05 |
| Test 2 registration | commit 5c6c5d9, span 2026-06-08..2026-09-06, data sha256 0873e29d…, v2 prompt 612d613b… | replay/data/preregistration-v2.json | 2026-12-05 |
| Test 2 result | v2-rule +2.21 bps/window CI -0.29..4.55 (no clear difference); v1-rule -2.33 CI -5.13..1.06; arena-rule -12.18 CI -14.44..-8.61 (worse); 136 leader changes in 539 windows | replay/data/result-v2.json | 2026-12-05 |
| Test 2 returns | v2 -5.7%, rule -16.3%, v1 -26.5%, arena -56.7%, hold -0.6%; moves 17/27/63/156 | replay/data/result-v2.json | 2026-12-05 |
| Arena vault (Hedera testnet) | 0xa1cef9c996f0dFeC5a7b607A0af5dC9FddD2c6Ad, topic 0.0.11761937, sticky handover N=12, M=100 bps, P=3; rule leads first | deployments/testnet.json | 2026-12-06 |
| First arena (retired 2026-12-06 after test 3) | 0xeE78E068262F75736894C147F3a0940194eB7ee6, topic 0.0.11748387 | deployments/testnet-arena1.json | 2026-12-05 |
| Arena break tests | not the leader 0xad23…, too wide 0x3f89…, too narrow 0xe8af… | HashScan | 2026-12-05 |
| Agent identities | ERC-8004 on Hedera testnet #371 rule, #372 v1, #373 v2; rule/v1/v2.trikal.eth linked (ENSIP-25) | deployments/agents.json; ens.ts read | 2026-12-05 |
| ERC-8004 on Hedera testnet | IdentityRegistry 0x8004A818… = contract 0.0.7919997, code present | eth_getCode via hashio | 2026-12-05 |
| HTS association cost | ~705k gas per token from a contract (3 tokens ran out under 2M) | tx 0xdd6278ff… actions | 2026-12-05 |
| Testnet pool price | 40 HBAR swapped for 70.403234 USDC | fund.ts output | 2026-12-05 |
| v1 sleeve (AI decision executed) | vault 0x6e44E24846cBA316932550F89aA46F0A2507DBda (0.0.11764585), topic 0.0.11764590; v1 chose ±3% half-width, skew +30%; propose 0x1359…8fcf, execute 0xa001…57db SUCCESS 1796571450 (15:37:30 UTC 6 Dec); funded 20.38 USDC + 15 WHBAR | deployments/testnet-sleeve.json; mirror node contracts/results | 2026-12-06 |
| Alpha Arena (Nof1) | Season 1 Oct-Nov 2025, six models x $10,000, more than half in the red; costs/over-trading blamed | Decrypt, Forklog (secondary press) | 2026-12-05 |

## Never claim
- "profitable", "beats holding" (it did not over the replay span)
- that the AI beats the rule (test 1 says v1 lost; test 2 not finished)
- that v2 beats the rule (its interval includes zero)
- that the arena beats the rule (test 2 says it lost)
- that the vault beats the rule (CI includes zero)
- that the vault replay was pre-registered (only its setting was fixed in advance)
- "audited", "production-ready"
- that the score is computed on-chain (it is computed off-chain from public data and posted by the scorer key)
