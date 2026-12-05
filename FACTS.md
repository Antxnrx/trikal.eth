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

## Never claim
- "profitable", "beats holding" (it did not over the replay span)
- that the AI beats the rule (the pre-registered test says it lost)
- that the vault beats the rule (CI includes zero)
- that the vault replay was pre-registered (only its setting was fixed in advance)
- "audited", "production-ready"
- that the score is computed on-chain (it is computed off-chain from public data and posted by the scorer key)
