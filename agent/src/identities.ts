// Gives each strategy in the arena its own identity:
//   - an ERC-8004 agent identity on Hedera testnet (IdentityRegistry 0x8004A818…, the same CREATE2
//     address as on Sepolia; registry contract 0.0.7919997)
//   - a public registration file (web/agents/<id>.json, served at <site>/agents/<id>.json)
//   - an ENS name, <id>.trikal.eth, written by `tsx agent/src/ens.ts agents` (resolver-only subnames)
// State: deployments/agents.json. Run: TRIKAL_NETWORK=testnet npx tsx agent/src/identities.ts
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { ethers } from "ethers";
import { net } from "./config.js";
import { wallet, txLink } from "./hedera.js";
import { STRATEGIES } from "./scoring.js";
import { PROMPT_HASH } from "./brain.js";
import { TIMING_PROMPT_HASH } from "./timing.js";

const n = net();
const REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
const SITE = process.env.TRIKAL_SITE_URL ?? "https://trikal.aexiz.in";
const OUT = "deployments/agents.json";
const dep = JSON.parse(readFileSync(`deployments/${n.name}.json`, "utf8"));
const state: Record<string, any> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const ABOUT: Record<string, { name: string; description: string; prompt: string | null }> = {
  rule: { name: "trikal rule", description: "A volatility rule for the trikal arena on SaucerSwap V2 (Hedera): it re-centres a liquidity range when the price leaves it, with a width set by recent volatility. No AI. It manages the money until an AI agent beats its record.", prompt: null },
  v1: { name: "trikal v1", description: "An LLM agent in the trikal arena on SaucerSwap V2 (Hedera). Every 4 hours it picks its own range width and tilt. It lost its pre-registered test against the rule.", prompt: PROMPT_HASH },
  v2: { name: "trikal v2", description: "An LLM agent in the trikal arena on SaucerSwap V2 (Hedera). The rule decides the range; the model decides only when to re-centre, and states the net gain it expects.", prompt: TIMING_PROMPT_HASH },
};
const registry = new ethers.Contract(REGISTRY, ["function register(string agentURI) returns (uint256)", "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"], wallet("OWNER_PRIVATE_KEY"));

for (const [j, id] of STRATEGIES.entries()) {
  const uri = `${SITE}/agents/${id}.json`;
  if (!state[id]?.erc8004) {
    const rc = await (await registry.register(uri, { gasLimit: 600_000 })).wait();
    let tokenId: string | null = null;
    for (const log of rc!.logs) {
      try {
        const ev = registry.interface.parseLog(log);
        if (ev?.name === "Transfer") tokenId = ev.args.tokenId.toString();
      } catch {}
    }
    if (!tokenId) throw new Error(`no agent id in ${rc!.hash}`);
    state[id] = { strategy: j, erc8004: tokenId, registry: REGISTRY, chainId: 296, uri, ens: `${id}.trikal.eth`, registerTx: rc!.hash };
    writeFileSync(OUT, JSON.stringify(state, null, 1));
    console.log(`${id}: ERC-8004 agent #${tokenId} on Hedera testnet  ${txLink(rc!.hash)}`);
  }
  const a = ABOUT[id];
  writeFileSync(
    `web/agents/${id}.json`,
    JSON.stringify(
      {
        type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
        name: a.name,
        description: a.description,
        image: "",
        endpoints: [
          { name: "ENS", endpoint: `${id}.trikal.eth` },
          { name: "web", endpoint: SITE },
          { name: "arena vault", endpoint: `eip155:296:${dep.vault}` },
          { name: "decision log", endpoint: `hedera:testnet:${dep.topicId}` },
        ],
        registrations: [{ agentId: Number(state[id].erc8004), agentRegistry: `eip155:296:${REGISTRY}` }],
        supportedTrust: ["reputation"],
        trikal: { strategy: j, promptSha256: a.prompt },
      },
      null,
      1,
    ),
  );
}
console.log(`wrote ${OUT} and web/agents/*.json`);
process.exit(0);
