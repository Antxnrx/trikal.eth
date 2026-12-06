# trikal
An arena for AI liquidity managers on the SaucerSwap V2 USDC/HBAR pool on Hedera.
Three strategies decide every 4 hours for their own positions: a volatility rule (rule.trikal.eth), an LLM that picks its own range (v1.trikal.eth) and an LLM that decides only when to re-centre on the rule's range (v2.trikal.eth).
The vault holds the leader's range. A challenger takes over only when its sum over the last 12 scored windows beats the leader's by more than 100 bps, 3 windows in a row (sticky handover, registered as test 3 before it was run). The rule leads first; ties keep the leader.
The agents are a fleet under trikal.eth, and the arena is its selection step: money flows to the strategy with the proven record, away from the rest. v2 was built from v1's recorded failures.
The vault contract enforces the owner's limits, refuses anything outside them, and refuses moves for anyone but the leader.
Limits: text record trikal.mandate (JSON). Scores: trikal.score. Vault: trikal.vault. Decision log: trikal.topic (HCS). Agents: trikal.agents.
Who may change what is governed by a Bloxchain account (trikal.governance): the scorer writes the score, the agent writes nothing, the owner changes the mandate only after a 1-day time lock.
Ask it over MCP: agent-endpoint[mcp] (tools: who_manages_the_money, latest_decisions, scores, agents).
