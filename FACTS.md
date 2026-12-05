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

## Never claim
- "profitable", "beats holding" (it did not over the replay span)
- any AI-vs-rule result before the replay or live score produces it
- "audited", "production-ready"
- that the score is computed on-chain (it is computed off-chain from public data and posted by the scorer key)
