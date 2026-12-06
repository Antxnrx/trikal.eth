# Judging trikal? Start here

Two minutes, no wallet, nothing to install. Everything below runs against the live system.

**Live page:** https://trikal.aexiz.in

> **Live since 12:07 UTC on 6 December 2026 (5:37 PM IST), on a new vault.** It is scored every 4 hours from **17:00 UTC (10:30 PM IST) on 6 December**: a round is scored only once its 4 hours of market data are complete, so before that time the scoreboard is empty by design. Decisions, reasons and the vault's moves are already on-chain.

> **An AI decision, executed:** in the v1 sleeve (a small second vault v1 manages directly, same on-chain limits), v1 chose a ±3% band skewed upward and the vault minted it: [propose](https://hashscan.io/testnet/transaction/0x135931a61acda549a9908ddc2b8ebba7a718e99366a727da393352904d598fcf) → [execute](https://hashscan.io/testnet/transaction/0xa0013239cc9f0c547ed526626a3f8319c228433bc40c3c74df5ddc09595457db), 6 Dec 15:37 UTC, decision on HCS topic [0.0.11764590](https://hashscan.io/testnet/topic/0.0.11764590).

## What trikal is, in one paragraph

Every 4 hours, two AI agents read the live SaucerSwap pool and decide whether moving a liquidity position will earn more in fees than the 30 bps the move costs, and where to put it, and they write down why. A vault contract on Hedera follows whichever player has the better public record, within the owner's limits. The third player is a simple volatility rule, which holds the money first: an AI takes over only by beating the holder by more than 1% over the last 12 rounds, three rounds in a row. Every choice, every reason and every score is public, and the page checks all of it in your browser.

## 1. Open the page (30 seconds)

- Under the headline, a line turns green: **"Checked in your browser just now: no record was changed…"** The page fetched the raw records from Hedera and SaucerSwap and checked them itself. Nothing comes from our server.
- The chart is the live HBAR price. The orange band is where the money is working now. The clock shows who holds the money and when the next decision is.

## 2. Try it yourself (one minute): [trikal.aexiz.in/#try](https://trikal.aexiz.in/#try)

- **Can you break the vault's rules?** Pick **v1**, press **Ask the vault**: the real contract refuses, because only the player holding the money can move it. Pick **Rule**, drag the band to ±0.2% or ±15%: refused, too narrow or too wide. Press **Try the rule's own band**: allowed. Each answer is a live read-only call to the vault contract on Hedera testnet.
- **Try to fake the record.** Press **Change one letter**: one letter of a real AI's reason changes, and the page shows the next record no longer matches. Every decision on the Hedera log is sealed to the one before it.
- **Ask trikal a question.** The buttons ask trikal the same way an AI assistant would (MCP), and show the answer in plain English.

## 3. Where each prize's work is

| Prize | What to look at |
|---|---|
| **Hedera · Smartest DeFi Agent** | An AI decision executed: v1 chose a ±3% band and the v1 sleeve vault minted it ([execute](https://hashscan.io/testnet/transaction/0xa0013239cc9f0c547ed526626a3f8319c228433bc40c3c74df5ddc09595457db)) · the [vault contract](https://hashscan.io/testnet/contract/0xa1cef9c996f0dFeC5a7b607A0af5dC9FddD2c6Ad) that holds the money on SaucerSwap and refuses bad moves · the [public decision log](https://hashscan.io/testnet/topic/0.0.11761937) (Hedera Consensus Service) · an ERC-8004 identity for each player (#371, #372, #373) · [the three tests](https://trikal.aexiz.in/#tests) of whether an AI beats the rule, with rules written down before the AI saw the data |
| **ENS · AI Agents with ENSv2** | [`trikal.eth`](https://sepolia.app.ens.domains/trikal.eth) on Sepolia: the page finds the vault, log and limits through this name · per-record write permissions · `rule`, `v1` and `v2.trikal.eth`, each with its live score · the MCP address published as `agent-endpoint[mcp]` · ENSIP-25 (ERC-8004 link), ENSIP-26 (agent context and endpoints), ENSIP-28 (accounts with signed consent), ENSIP-31 (payment preference) |
| **Bloxchain (ParticleCS)** | The [governed account](https://sepolia.etherscan.io/address/0xDAfe72439F79EF746DE79f0088df83E85b25AFd2) that holds the right to change the limits · limits change only after a 1-day wait: an early approval was refused (`BeforeReleaseTime`), then the owner approved after the day ([approval](https://sepolia.etherscan.io/tx/0xa6a64eed435ba58e6e495e28608f6a17d9db9386e665d7203694be3542d58706)) · an agent trying to change its own limits is refused (`NoPermission`) · changes allowed and refused on-chain, with transaction links in the [README](../README.md#results) |

## 4. Check it from a terminal (optional)

```bash
git clone https://github.com/MeghVyas3132/Trikal.eth && cd Trikal.eth && npm ci
npm run verify    # the log's chain, every vault move against its record, every score recomputed
```

Or ask trikal directly:

```bash
curl -s https://trikal.aexiz.in/mcp -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"who_manages_the_money","arguments":{}}}'
```

## The honest result

In three tests on past data, no AI clearly beat the simple rule. That is why the vault starts with the rule and makes an AI prove itself before it gets the money. If an AI does pull ahead, the handover happens on-chain, by the vault's own rules.
