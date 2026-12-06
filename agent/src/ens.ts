// trikal.eth on Sepolia ENSv2: the agent's identity, its mandate and its score, with write rights
// split by record (ENSv2 Enhanced Access Control) and governed by the Bloxchain account:
//   trikal.score   -> only TrikalScoreWriter may write it (and only the governed account may call the writer)
//   trikal.mandate -> only the governed account may write it (and only through its 1-day time lock)
//   everything else -> the owner, until `renounce`, after which nobody can change it
//
// Steps (state in deployments/ens.json):
//   tsx agent/src/ens.ts setup        resolver, name, score writer, key-scoped roles, ERC-8004 entry, records
//   tsx agent/src/ens.ts records      (re)write the owner-held records (vault, topic, endpoints)
//   tsx agent/src/ens.ts reject-ens   agent key writes trikal.mandate directly: mined, refused by ENS
//   tsx agent/src/ens.ts renounce     owner gives up its root roles on the resolver
//   tsx agent/src/ens.ts read         every record, read back through the Universal Resolver
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  encodeFunctionData,
  encodeAbiParameters,
  keccak256,
  toHex,
  zeroAddress,
  parseEventLogs,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { namehash } from "viem/ens";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import "dotenv/config";
import { ENS, dns, interop, readRecords, TEXT_KEYS } from "./ensread.js";

const OUT = "deployments/ens.json";
const RPC = process.env.SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com";
const pk = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n} in .env`);
  return privateKeyToAccount(v as Hex);
};
// `read` needs no keys (CI and anyone else can run it); every other step signs.
const keyless = process.argv[2] === "read";
const owner = keyless ? (null as unknown as PrivateKeyAccount) : pk("OWNER_PRIVATE_KEY");
const agent = keyless ? (null as unknown as PrivateKeyAccount) : pk("AGENT_PRIVATE_KEY");
const pub = createPublicClient({ chain: sepolia, transport: http(RPC) }) as PublicClient;
const W = (a: PrivateKeyAccount) => createWalletClient({ account: a, chain: sepolia, transport: http(RPC) });
const link = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;
const SITE = process.env.TRIKAL_SITE_URL ?? "https://trikal.aexiz.in";
const REPO_RAW = "https://raw.githubusercontent.com/Antxnrx/trikal.eth/main";

const registrarAbi = parseAbi([
  "function isAvailable(string) view returns (bool)",
  "function getRegisterPrice(string,uint64,address) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string,address,bytes32,address,address,uint64,bytes32) pure returns (bytes32)",
  "function commit(bytes32)",
  "function register(string,address,bytes32,address,address,uint64,address,bytes32) returns (uint256)",
]);
const erc20Abi = parseAbi(["function mint(address,uint256)", "function approve(address,uint256) returns (bool)"]);
const factoryAbi = parseAbi([
  "function deployProxy(address,uint256,bytes) returns (address)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);
const resolverAbi = parseAbi([
  "function initialize((address account,uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setText(bytes name, string key, string value)",
  "function setData(bytes name, string key, bytes value)",
  "function multicall(bytes[] calls) returns (bytes[])",
  "function grantSetterRoles(bytes setter, address account) returns (bool)",
  "function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)",
  "function revokeRootRoles(uint256 roleBitmap, address account) returns (bool)",
  "error EACRootResourceNotAllowed()",
  "function roles(uint256 resource, address account) view returns (uint256)",
  "error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)",
  "error EACCannotGrantRoles(uint256 resource, uint256 roleBitmap, address account)",
]);
const identityAbi = parseAbi(["function register(string agentURI) returns (uint256)", "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)"]);
const ALL_ROLES = BigInt("0x" + "1".repeat(64));

const state: any = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { name: ENS.name, txs: {} };
const save = () => writeFileSync(OUT, JSON.stringify(state, null, 1));
async function send(label: string, p: any, who = owner) {
  const { request } = await pub.simulateContract({ account: who, ...p });
  const hash = await W(who).writeContract(request as any);
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`${label} reverted: ${link(hash)}`);
  state.txs[label] = hash;
  save();
  console.log(`${label}: ${link(hash)}`);
  return rc;
}

function ownerRecords(): Hex[] {
  const n = state.dnsName as Hex;
  const T = (k: string, v: string) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [n, k, v] });
  const D = (k: string, v: Hex) => encodeFunctionData({ abi: resolverAbi, functionName: "setData", args: [n, k, v] });
  const gov = existsSync("deployments/governed.json") ? JSON.parse(readFileSync("deployments/governed.json", "utf8")) : {};
  const hed = existsSync("deployments/testnet.json") ? JSON.parse(readFileSync("deployments/testnet.json", "utf8")) : {};
  const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
  const calls: Hex[] = [
    T("agent-context", readFileSync("ens/agent-context.md", "utf8").trim()),
    T("agent-endpoint[web]", SITE),
    T("agent-endpoint[mcp]", `${SITE}/mcp`), // read-only MCP tools (agent/src/mcp.ts)
    T("url", SITE),
    T("description", "An arena on Hedera: a volatility rule and two AI agents manage the same SaucerSwap V2 liquidity position. The vault follows whichever has the best recent record; the rule keeps the money until an AI beats it."),
    T("trikal.rule", JSON.stringify({ k: pre.rule.k, trigger: pre.rule.trigger, windowHours: pre.rule.windowHours })),
    T("trikal.prompt", pre.promptSha256),
    T("trikal.governance", gov.account ? `eip155:11155111:${gov.account}` : ""),
  ];
  if (state.agentId) calls.push(T(`agent-registration[${interop(11155111, ENS.identityRegistry)}][${state.agentId}]`, "1"));
  const agents = existsSync("deployments/agents.json") ? JSON.parse(readFileSync("deployments/agents.json", "utf8")) : {};
  if (Object.keys(agents).length) calls.push(T("trikal.agents", Object.values(agents).map((a: any) => a.ens).join(" ")));
  if (hed.vault) calls.push(T("trikal.vault", `eip155:296:${hed.vault}`), T("trikal.topic", `hedera:testnet:${hed.topicId}`));
  // ENSIP-31: paid in USDC on Hedera testnet (HTS token 0.0.5449 as its EVM address)
  calls.push(D("payment-preference", interop(296, "0x0000000000000000000000000000000000001549")));
  // ENSIP-28: the agent key on Hedera testnet and Sepolia, each with the agent's own signed consent
  for (const chainId of [296, 11155111]) {
    calls.push(D(`accounts[${chainId}]`, encodeAbiParameters([{ type: "address" }], [agent.address])));
    if (state.consent?.[chainId]) {
      const c = state.consent[chainId];
      calls.push(D(`accounts[${chainId}][${agent.address.toLowerCase()}]`, encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [BigInt(c.expiresAt), c.sig])));
    }
  }
  return calls;
}

/** Resolver-only subnames: <id>.trikal.eth for each strategy, written into trikal.eth's own resolver. */
function agentRecords(): Hex[] {
  const agents = JSON.parse(readFileSync("deployments/agents.json", "utf8"));
  const calls: Hex[] = [];
  for (const [id, a] of Object.entries<any>(agents)) {
    const file = JSON.parse(readFileSync(`web/agents/${id}.json`, "utf8"));
    const name = dns(a.ens);
    const T = (k: string, v: string) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, k, v] });
    calls.push(
      T("description", file.description),
      T("url", `${SITE}/agents/${id}.json`),
      T("agent-endpoint[web]", SITE),
      T(`agent-registration[${interop(a.chainId, a.registry)}][${a.erc8004}]`, "1"),
      T("trikal.strategy", String(a.strategy)),
      T("trikal.arena", ENS.name),
      T("trikal.prompt", file.trikal.promptSha256 ?? "none (no model)"),
    );
  }
  return calls;
}

const steps: Record<string, () => Promise<void>> = {
  async setup() {
    const gov = existsSync("deployments/governed.json") ? JSON.parse(readFileSync("deployments/governed.json", "utf8")) : {};
    if (!gov.account) throw new Error("mint the governed account first: tsx agent/src/governed.ts mint");
    state.dnsName = dns(ENS.name);
    state.node = namehash(ENS.name);
    save();

    if (!state.resolver) {
      const salt = BigInt(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "address" }, { type: "uint256" }], [keccak256(toHex("OwnedResolver")), owner.address, BigInt(Date.now())])));
      const init = encodeFunctionData({ abi: resolverAbi, functionName: "initialize", args: [[{ account: owner.address, roleBitmap: ALL_ROLES }], []] });
      const rc = await send("resolver", { address: ENS.factory, abi: factoryAbi, functionName: "deployProxy", args: [ENS.resolverImpl, salt, init] });
      state.resolver = parseEventLogs({ abi: factoryAbi, logs: rc.logs, eventName: "ProxyDeployed" })[0].args.proxyAddress;
      save();
    }

    if (!state.txs.register) {
      const label = ENS.name.replace(/\.eth$/, "");
      if (!(await pub.readContract({ address: ENS.registrar, abi: registrarAbi, functionName: "isAvailable", args: [label] }))) throw new Error(`${ENS.name} is taken`);
      const duration = 31536000n;
      const [base, premium] = (await pub.readContract({ address: ENS.registrar, abi: registrarAbi, functionName: "getRegisterPrice", args: [label, duration, ENS.mockUsdc] })) as [bigint, bigint];
      await send("usdc-mint", { address: ENS.mockUsdc, abi: erc20Abi, functionName: "mint", args: [owner.address, base + premium] });
      await send("usdc-approve", { address: ENS.mockUsdc, abi: erc20Abi, functionName: "approve", args: [ENS.registrar, base + premium] });
      const secret = keccak256(toHex(`${owner.address}-${Date.now()}`));
      const ref = ("0x" + "00".repeat(32)) as Hex;
      const commitment = await pub.readContract({ address: ENS.registrar, abi: registrarAbi, functionName: "makeCommitment", args: [label, owner.address, secret, zeroAddress, state.resolver, duration, ref] });
      const c = await send("commit", { address: ENS.registrar, abi: registrarAbi, functionName: "commit", args: [commitment] });
      const t0 = (await pub.getBlock({ blockNumber: c.blockNumber })).timestamp;
      console.log("waiting 70 s of block time (commit-reveal)…");
      while ((await pub.getBlock()).timestamp < t0 + 70n) await new Promise((r) => setTimeout(r, 6000));
      await send("register", { address: ENS.registrar, abi: registrarAbi, functionName: "register", args: [label, owner.address, secret, zeroAddress, state.resolver, duration, ENS.mockUsdc, ref] });
    }

    if (!state.scoreWriter) {
      const art = JSON.parse(readFileSync("contracts/out/TrikalScoreWriter.sol/TrikalScoreWriter.json", "utf8"));
      const hash = await W(owner).deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [gov.account, state.resolver, state.dnsName] } as any);
      const rc = await pub.waitForTransactionReceipt({ hash });
      state.scoreWriter = rc.contractAddress;
      state.txs.scoreWriter = hash;
      save();
      console.log(`score writer ${state.scoreWriter}: ${link(hash)}`);
    }

    const setter = (key: string) => encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [state.dnsName, key, ""] });
    if (!state.txs["grant-score"]) await send("grant-score", { address: state.resolver, abi: resolverAbi, functionName: "grantSetterRoles", args: [setter("trikal.score"), state.scoreWriter] });
    if (!state.txs["grant-mandate"]) await send("grant-mandate", { address: state.resolver, abi: resolverAbi, functionName: "grantSetterRoles", args: [setter("trikal.mandate"), gov.account] });

    // ERC-8004 identity (ENSIP-25 links the name to this entry)
    if (!state.agentId) {
      const rc = await send("erc8004-register", { address: ENS.identityRegistry, abi: identityAbi, functionName: "register", args: [`${REPO_RAW}/ens/agent-registration.json`] });
      const ev = parseEventLogs({ abi: identityAbi, logs: rc.logs, eventName: "Transfer" }).find((e) => e.args.from === zeroAddress);
      state.agentId = String(ev!.args.tokenId);
      save();
    }

    // ENSIP-28 consent: the agent key signs that trikal.eth may list it
    state.consent ??= {};
    for (const chainId of [296, 11155111]) {
      if (state.consent[chainId]) continue;
      const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 86400);
      const sig = await agent.signTypedData({
        domain: { name: "ENS Name Owned Accounts", version: "1", chainId: 11155111 },
        types: { Consent: [{ name: "node", type: "bytes32" }, { name: "accountChainId", type: "uint256" }, { name: "account", type: "address" }, { name: "expiresAt", type: "uint256" }] },
        primaryType: "Consent",
        message: { node: state.node, accountChainId: BigInt(chainId), account: agent.address, expiresAt },
      });
      state.consent[chainId] = { expiresAt: String(expiresAt), sig };
      save();
    }

    // the starting mandate is set once here; every later change goes through the governed account's time lock
    if (!state.txs["mandate-initial"]) {
      await send("mandate-initial", { address: state.resolver, abi: resolverAbi, functionName: "setText", args: [state.dnsName, "trikal.mandate", readFileSync("ens/mandate.json", "utf8").trim()] });
    }
    await steps.records();
  },

  async records() {
    await send(`records-${Date.now()}`, { address: state.resolver, abi: resolverAbi, functionName: "multicall", args: [ownerRecords()] });
  },

  // each agent name gets its own score writer: a contract that can write only <id>.trikal.eth's
  // trikal.score, callable only by the governed account (then whitelisted there: governed.ts add-writers)
  async "agent-writers"() {
    const gov = JSON.parse(readFileSync("deployments/governed.json", "utf8"));
    const agents = JSON.parse(readFileSync("deployments/agents.json", "utf8"));
    const art = JSON.parse(readFileSync("contracts/out/TrikalScoreWriter.sol/TrikalScoreWriter.json", "utf8"));
    state.agentWriters ??= {};
    for (const [id, a] of Object.entries<any>(agents)) {
      const name = dns(a.ens);
      if (!state.agentWriters[id]) {
        const hash = await W(owner).deployContract({ abi: art.abi, bytecode: art.bytecode.object, args: [gov.account, state.resolver, name] } as any);
        const rc = await pub.waitForTransactionReceipt({ hash });
        state.agentWriters[id] = rc.contractAddress;
        state.txs[`writer-${id}`] = hash;
        save();
        console.log(`${a.ens} score writer ${rc.contractAddress}: ${link(hash)}`);
      }
      const setter = encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [name, "trikal.score", ""] });
      if (!state.txs[`grant-score-${id}`]) await send(`grant-score-${id}`, { address: state.resolver, abi: resolverAbi, functionName: "grantSetterRoles", args: [setter, state.agentWriters[id]] });
    }
  },

  // each strategy's ENS name (resolver-only subnames of trikal.eth), from deployments/agents.json
  async agents() {
    await send(`agents-${Date.now()}`, { address: state.resolver, abi: resolverAbi, functionName: "multicall", args: [agentRecords()] });
  },

  // REFUSED BY ENS: the agent key writes the mandate straight to the resolver (it holds no role there)
  async "reject-ens"() {
    const args = [state.dnsName, "trikal.mandate", '{"maxHalfWidthPct":50}'] as const;
    let why = "";
    try {
      await pub.simulateContract({ account: agent, address: state.resolver, abi: resolverAbi, functionName: "setText", args });
      why = "NOT REFUSED";
    } catch (e: any) {
      const r = e?.walk?.((x: any) => x?.data?.errorName) as any;
      why = r?.data?.errorName ? `${r.data.errorName}(${(r.data.args ?? []).map(String).join(", ")})` : (e.shortMessage ?? "reverted");
    }
    const hash = await W(agent).writeContract({ address: state.resolver, abi: resolverAbi, functionName: "setText", args, gas: 200_000n } as any);
    const rc = await pub.waitForTransactionReceipt({ hash });
    state.txs["rejected-agent-direct"] = hash;
    save();
    console.log(`agent writes trikal.mandate directly: status ${rc.status}, ${why}\n  ${link(hash)}`);
  },

  async renounce() {
    await send("owner-renounce", { address: state.resolver, abi: resolverAbi, functionName: "revokeRootRoles", args: [ALL_ROLES, owner.address] });
  },

  async read() {
    const r = await readRecords(pub, ENS.name, [...TEXT_KEYS, "trikal.agents", ...(state.agentId ? [`agent-registration[${interop(11155111, ENS.identityRegistry)}][${state.agentId}]`] : [])]);
    for (const [k, v] of Object.entries(r)) console.log(`${k.padEnd(28)} ${String(v).replace(/\n/g, " ").slice(0, 110)}`);
    const agents = existsSync("deployments/agents.json") ? JSON.parse(readFileSync("deployments/agents.json", "utf8")) : {};
    for (const a of Object.values<any>(agents)) {
      const ar = await readRecords(pub, a.ens, ["description", "trikal.strategy", "trikal.score", `agent-registration[${interop(a.chainId, a.registry)}][${a.erc8004}]`]);
      console.log(`${a.ens.padEnd(28)} strategy ${ar["trikal.strategy"] || "?"}, ERC-8004 #${a.erc8004} on Hedera: ${ar[`agent-registration[${interop(a.chainId, a.registry)}][${a.erc8004}]`] === "1" ? "linked" : "NOT linked"}; score: ${ar["trikal.score"] || "not written yet"}`);
    }
  },
};

const cmd = process.argv[2];
if (!steps[cmd]) {
  console.log(`steps: ${Object.keys(steps).join(" | ")}`);
  process.exit(1);
}
await steps[cmd]();
