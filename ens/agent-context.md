# trikal
An arena for AI liquidity managers on the SaucerSwap V2 USDC/HBAR pool on Hedera.
Three strategies decide every 4 hours for their own positions: a volatility rule (rule.trikal.eth), an LLM that picks its own range (v1.trikal.eth) and an LLM that decides only when to re-centre on the rule's range (v2.trikal.eth).
The vault holds the leader's range: the strategy with the best sum over its last 6 scored windows. The rule leads first; ties keep the leader.
The vault contract enforces the owner's limits, refuses anything outside them, and refuses moves for anyone but the leader.
Limits: text record trikal.mandate (JSON). Scores: trikal.score. Vault: trikal.vault. Decision log: trikal.topic (HCS). Agents: trikal.agents.
Who may change what is governed by a Bloxchain account (trikal.governance): the scorer writes the score, the agent writes nothing, the owner changes the mandate only after a 1-day time lock.
