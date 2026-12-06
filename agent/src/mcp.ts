// trikal's MCP endpoint: read-only tools any MCP client (an AI assistant, another agent) can call to
// ask who manages the money, why, and how each strategy scores. Like the live page, it has no
// address built in: it reads trikal.vault and trikal.topic from trikal.eth (Sepolia ENSv2), then
// reads the vault from Hedera and the decision log from the mirror node. It holds no key.
// Published in ENS as agent-endpoint[mcp] (ENSIP-26). Streamable HTTP, stateless.
// Run: npx tsx agent/src/mcp.ts   (PORT, default 8787; path /mcp)
import { createServer } from "node:http";
import { ethers } from "ethers";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { net } from "./config.js";
import { provider, vaultArtifact } from "./hedera.js";
import { ENS, sepoliaClient, readText } from "./ensread.js";
import { topicMessages, decisionsFrom, SCORE_UNIT, STRATEGIES } from "./scoring.js";

const n = net();
const pub = sepoliaClient();
const SITE = "https://trikal.aexiz.in";
const bps = (x: bigint | number) => Number(x) / SCORE_UNIT;

// trikal.eth -> vault and topic, re-read every 10 minutes
let found: { at: number; vault: string; topic: string } | null = null;
async function where() {
  if (found && Date.now() - found.at < 600_000) return found;
  const [v, t] = await Promise.all([readText(pub, ENS.name, "trikal.vault"), readText(pub, ENS.name, "trikal.topic")]);
  const vault = /^eip155:\d+:(0x[0-9a-fA-F]{40})$/.exec(v)?.[1];
  const topic = /^hedera:\w+:(0\.0\.\d+)$/.exec(t)?.[1];
  if (!vault || !topic) throw new Error(`could not read trikal.vault / trikal.topic from ${ENS.name}`);
  found = { at: Date.now(), vault, topic };
  return found;
}
const contract = (addr: string) => new ethers.Contract(addr, vaultArtifact().abi, provider(n));
const text = (x: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(x, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 1) }] });

function server() {
  const s = new McpServer({ name: "trikal", version: "1.0.0" });

  s.registerTool(
    "who_manages_the_money",
    {
      title: "Who manages the money",
      description:
        "Which strategy (the rule, or AI agents v1 / v2) currently manages trikal's SaucerSwap V2 liquidity vault on Hedera, each strategy's recent score, and the handover rule an AI must beat to take over. Read live from the vault contract, found through trikal.eth.",
      inputSchema: {},
    },
    async () => {
      const w = await where();
      const v = contract(w.vault);
      const [leader, sums, policy, margin, confirms, challenger, streak, scored, decided] = await Promise.all([
        v.leader(), v.recentSums(), v.policy(), v.handoverMargin(), v.handoverConfirms(), v.challenger(), v.streak(), v.scoreCount(), v.decisionCount(),
      ]);
      const ch = Number(challenger);
      return text({
        manages_the_money: STRATEGIES[Number(leader)],
        recent_sums_bps: Object.fromEntries(STRATEGIES.map((id, j) => [id, bps(sums[j])])),
        windows_counted: Number(policy.scoreWindows),
        handover_rule: `a challenger takes over only when its sum over the last ${policy.scoreWindows} windows beats the leader's by more than ${bps(margin)} bps, ${confirms} scored windows in a row; ties keep the leader; the rule leads first`,
        challenge_in_progress: ch < STRATEGIES.length ? { challenger: STRATEGIES[ch], windows_in_a_row: Number(streak) } : null,
        windows_scored: Number(scored),
        decisions: Number(decided),
        vault: `${n.hashscan}/contract/${w.vault}`,
        decision_log: `${n.hashscan}/topic/${w.topic}`,
        found_through: ENS.name,
        live_page: SITE,
      });
    },
  );

  s.registerTool(
    "latest_decisions",
    {
      title: "Latest decisions, with each agent's reasons",
      description:
        "The most recent 4-hourly decisions from trikal's hash-chained HCS log: the market inputs, what the rule, v1 and v2 each chose and why (in their own words), and what the vault did.",
      inputSchema: { count: z.number().int().min(1).max(10).default(3).describe("how many decisions, newest first") },
    },
    async ({ count }) => {
      const w = await where();
      const msgs = await topicMessages(n, w.topic);
      const outcomes = new Map(msgs.filter((m) => m.json?.type && m.json.type !== "decision" && m.json.id !== undefined).map((m) => [m.json.id, m.json]));
      const ds = decisionsFrom(msgs).slice(-count).reverse();
      return text(
        ds.map((d) => ({
          decision: d.id,
          window_start_utc: new Date(d.w * 1000).toISOString(),
          vault_followed: STRATEGIES[d.lead],
          market: d.in,
          choices: d.agents.map((a: any) => ({ strategy: a.id, action: a.act, range: a.lo ? [a.lo, a.hi] : null, why: a.why, ...(a.gain !== undefined ? { estimated_gain_bps: a.gain } : {}) })),
          vault_result: outcomes.get(d.id)?.type ?? (d.outcome ?? "see the log"),
          hcs_sequence: d.seq,
        })),
      );
    },
  );

  s.registerTool(
    "scores",
    {
      title: "Scores per window",
      description:
        "Each strategy's result for the most recent scored 4-hour windows, as posted on-chain by the scorer (replayed on real SaucerSwap mainnet data), plus what simply holding the two tokens would have made.",
      inputSchema: { count: z.number().int().min(1).max(20).default(6).describe("how many windows, newest first") },
    },
    async ({ count }) => {
      const w = await where();
      const v = contract(w.vault);
      const total = Number(await v.scoreCount());
      const ids = Array.from({ length: Math.min(count, total) }, (_, i) => total - 1 - i);
      const rows = await Promise.all(ids.map((i) => v.score(i)));
      return text({
        windows_scored: total,
        scores: rows.map((s: any, k) => ({
          score_id: ids[k],
          decisions: [Number(s.fromDecision), Number(s.toDecision)],
          bps: Object.fromEntries(STRATEGIES.map((id, j) => [id, bps(s.bps[j])])),
          hold_bps: bps(s.holdBps),
          settled_utc: new Date(Number(s.settledAt) * 1000).toISOString(),
        })),
        note: "100 bps = 1%. Every number can be recomputed from public data: npm run verify in the repo, or the live page.",
      });
    },
  );

  s.registerTool(
    "agents",
    {
      title: "The agents and their ENS names",
      description: "trikal's strategies as ENS names (rule/v1/v2.trikal.eth), each with its live score record and its ERC-8004 identity on Hedera testnet.",
      inputSchema: {},
    },
    async () => {
      const out = await Promise.all(
        STRATEGIES.map(async (id) => ({ name: `${id}.${ENS.name}`, score: await readText(pub, `${id}.${ENS.name}`, "trikal.score"), registration: `${SITE}/agents/${id}.json` })),
      );
      return text({ agents: out, what: { rule: "volatility rule: re-centres when the price leaves its range", v1: "LLM picks its own range", v2: "LLM decides only when to re-centre on the rule's range" } });
    },
  );
  return s;
}

const PORT = Number(process.env.PORT ?? 8787);
createServer(async (req, res) => {
  if (req.url?.split("?")[0] !== "/mcp") {
    res.writeHead(404, { "content-type": "text/plain" }).end("trikal MCP endpoint: POST /mcp\n");
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(405, { allow: "POST", "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "use POST (stateless server)" }, id: null }));
    return;
  }
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 64_000) return void res.writeHead(413).end();
  }
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    const s = server();
    res.on("close", () => {
      transport.close();
      s.close();
    });
    await s.connect(transport);
    await transport.handleRequest(req, res, JSON.parse(body || "null"));
  } catch (e: any) {
    if (!res.headersSent) res.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: String(e.message).slice(0, 200) }, id: null }));
  }
}).listen(PORT, () => console.log(`trikal MCP on :${PORT}/mcp (${n.name})`));
