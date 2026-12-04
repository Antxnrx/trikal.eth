# trikal.eth — Temporal Offset Trading Agent

**trikal** (Sanskrit: तिकाल) — three times. Past. Present. Future.

---

## The Core Insight

Every DeFi agent reads *current* state and reacts. trikal reads current state and predicts *next* state — then acts as if it's already there.

The prediction horizon = Hedera's confirmation time (3–5 seconds). The agent isn't trying to predict hours ahead. It's exploiting the small but real window between observation and finality.

---

## How It Works

```
READ pool state → PREDICT direction (Claude LLM) → COMMIT hash to HCS
         ↓                                                    ↓
    wait 5s (window)                             [timestamp on HashScan]
         ↓                                                    ↓
  CHECK outcome ←←←←← REVEAL prediction to HCS ←←←←←←←←←←←←
```

1. **Read** — HBAR/USD price, 24h trend, volume, buy/sell pressure
2. **Predict** — Claude generates `{direction, confidence, reasoning}`
3. **Commit** — hash of prediction published to Hedera Consensus Service *before* acting
4. **Execute** — swap on SaucerSwap based on prediction
5. **Reveal** — original prediction published to HCS after window closes
6. **Proof** — HashScan timestamps prove prediction predated outcome

---

## Why This Is Different

- Normal bot: *reads price → fires rule → executes*
- trikal: *reads price → reasons about future → commits to prediction → executes → proves it*

The agent makes falsifiable claims about the future and puts capital behind them. The commit-reveal on HCS is on-chain proof of reasoning — not just results.

---

## Prize Targets

| Prize | Amount | Why We Qualify |
|---|---|---|
| Hedera Smartest DeFi Agent | $7K | LLM reasoning + autonomous DeFi execution |
| ENS (subname registry) | $5K | `trikal.eth` subname with accuracy/streak text records |
| Hedera Most Profitable Agent | $7K | x402 prediction endpoint at 0.001 HBAR/call |

---

## Stack

- **Hedera SDK** — HCS commit/reveal, testnet transactions
- **Anthropic SDK** — Claude claude-haiku-4-5-20251001 for predictions
- **SaucerSwap** — HBAR/SAUCE pool on Hedera mainnet
- **ENS** — `trikal.eth` subname, trust metadata
- **x402** — micropayment gate on prediction endpoint
- **Next.js + Recharts** — live dashboard
