# trikal
AI liquidity manager for the SaucerSwap V2 USDC/HBAR pool on Hedera.
Every 4 hours it proposes a range or holds. A volatility rule decides beside it.
The vault contract enforces the owner's limits and refuses anything outside them.
A scorer posts AI-vs-rule results on-chain; when the AI trails, the vault accepts only the rule's ranges.
Limits: text record trikal.mandate (JSON). Score: trikal.score. Vault: trikal.vault. Decision log: trikal.topic (HCS).
Who may change what is governed by a Bloxchain account (trikal.governance): the scorer writes the score, the agent writes nothing, the owner changes the mandate only after a 1-day time lock.
