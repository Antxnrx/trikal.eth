// The v1 sleeve: a second, small TrikalArena vault where an AI's decision is executed directly.
//
// The main arena hands the money to an AI only after it out-scores the rule (12 windows, >1%, 3 in a
// row), so until then every executed move is the rule's. The sleeve shows the other half of the
// loop today: v1 (the model that picks its own range, same registered prompt) decides, and a vault
// on Hedera executes that decision, under the same on-chain checks: width limits, the 60-second
// delay, the price-in-range re-check at execution, cooldown and daily cap.
//
// How it maps onto the contract, plainly: the sleeve vault is the same TrikalArena bytecode with two
// seats and no scoring. Seat 0 leads from the start (that is how the contract is built), so v1's range
// is proposed in seat 0's slot, with its own range as the reference range. Nothing else differs.
// Its decisions and results go to their own HCS topic, separate from the arena's log.
//
// Run (testnet):
//   npx tsx agent/src/sleeve.ts deploy          deploy, associate tokens, create the HCS topic
//   npx tsx agent/src/sleeve.ts fund [wrap] [swap] [fee]   small amounts of testnet HBAR (default 15 15 5)
//   npx tsx agent/src/sleeve.ts act             ask v1, and if it moves, propose -> wait -> execute
import { readFileSync, writeFileSync, existsSync, appendFileSync } from "node:fs";
import { ethers } from "ethers";
import { net, defaultPolicy, need } from "./config.js";
import { MAINNET_USDC_HBAR as M, priceToTick, snap } from "./lp.js";
import { ruleDecide, type RuleParams } from "./rule.js";
import { buildFeatures } from "./features.js";
import { decide, modelFromEnv, PROMPT_HASH } from "./brain.js";
import { recentCandles } from "./market.js";
import { wallet, vault, vaultArtifact, poolTick, mintFeeTinybar, txLink, accountId, ERC20_ABI } from "./hedera.js";
import { createTopic, post, sha256 } from "./hcs.js";
import { feeEstimate } from "../../replay/src/ai.js";
import { readMandate } from "./ensread.js";
import { REASONS } from "./scoring.js";

const n = net();
if (n.name !== "testnet") throw new Error("the sleeve runs on testnet only");
const OUT = `deployments/${n.name}-sleeve.json`;
const LOG = `.trikal/sleeve-decisions-${n.name}.jsonl`;
const CAPITAL_USD = Number(process.env.TRIKAL_CAPITAL_USD ?? 50);
const COSTS = { mintFeeUsd: 0.05, gasUsd: 0.1 };
const pre = JSON.parse(readFileSync("replay/data/preregistration.json", "utf8"));
const RP: RuleParams = pre.rule;
const RHO: number = pre.simulator.rho;
const dep: any = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {};
const save = () => writeFileSync(OUT, JSON.stringify(dep, null, 1));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function gasFor(estimate: () => Promise<bigint>, fallback: bigint): Promise<bigint> {
  try {
    return ((await estimate()) * 12n) / 10n;
  } catch {
    return fallback;
  }
}

async function deploy() {
  const owner = wallet("OWNER_PRIVATE_KEY");
  const agent = new ethers.Wallet(need("AGENT_PRIVATE_KEY")).address;
  const scorer = new ethers.Wallet(need("SCORER_PRIVATE_KEY")).address;
  if (!dep.vault) {
    const { abi, bytecode } = vaultArtifact();
    const policy = defaultPolicy(n.spec);
    const c = await new ethers.ContractFactory(abi, bytecode, owner).deploy(n.npm, n.pool, n.usdc.evm, n.whbar.evm, n.fee, n.spec.tickSpacing, agent, scorer, policy, 2, { gasLimit: 5_000_000 });
    const rc = await c.deploymentTransaction()!.wait();
    Object.assign(dep, { kind: "TrikalArena (v1 sleeve)", vault: await c.getAddress(), deployTx: rc!.hash, policy, deployedAt: new Date().toISOString(), network: n.name, owner: owner.address, agent });
    save();
    console.log(`sleeve vault ${dep.vault}  ${txLink(rc!.hash)}`);
  }
  if (!dep.associateTx) {
    const v = new ethers.Contract(dep.vault, vaultArtifact().abi, owner);
    const a = await (await v.associate([n.usdc.evm, n.whbar.evm, n.lpNft.evm], { gasLimit: 3_000_000 })).wait();
    dep.associateTx = a!.hash;
    save();
    console.log(`associated USDC, WHBAR, LP NFT  ${txLink(a!.hash)}`);
  }
  dep.vaultAccountId = dep.vaultAccountId ?? (await accountId(dep.vault));
  if (!dep.topicId) {
    dep.topicId = await createTopic(`trikal v1 sleeve ${n.name} vault ${dep.vault}`);
    const g = await post(dep.topicId, { type: "genesis", kind: "TrikalArena v1 sleeve", vault: dep.vault, network: n.name, manager: "v1", prompt: PROMPT_HASH, note: "v1's decisions are executed directly, under the vault's own limits" } as any);
    console.log(`HCS topic ${dep.topicId} (genesis seq ${g.seq})`);
  }
  save();
}

async function fund() {
  const owner = wallet("OWNER_PRIVATE_KEY");
  const [wrap, swap, fee] = process.argv.slice(3).map(Number);
  const W = ethers.parseEther(String(wrap || 15));
  const S = ethers.parseEther(String(swap || 15));
  const F = ethers.parseEther(String(fee || 5));
  const tb = (x: bigint) => x / 10n ** 10n;
  const usdc = new ethers.Contract(n.usdc.evm, ERC20_ABI, owner);
  const whbar = new ethers.Contract(n.whbar.evm, ERC20_ABI, owner);
  const u0 = await usdc.balanceOf(owner.address);
  const w0 = await whbar.balanceOf(owner.address);
  const helper = new ethers.Contract(n.whbarContract, ["function deposit() payable"], owner);
  let r = await (await helper.deposit({ value: W, gasLimit: 300_000 })).wait();
  console.log(`wrapped ${ethers.formatEther(W)} HBAR  ${txLink(r!.hash)}`);
  const router = new ethers.Contract(n.router, ["function exactInput((bytes path,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum)) payable returns (uint256)", "function refundETH() payable", "function multicall(bytes[]) payable returns (bytes[])"], owner);
  const path = ethers.solidityPacked(["address", "uint24", "address"], [n.whbar.evm, n.fee, n.usdc.evm]);
  const calls = [
    router.interface.encodeFunctionData("exactInput", [{ path, recipient: owner.address, deadline: Math.floor(Date.now() / 1000) + 600, amountIn: tb(S), amountOutMinimum: 0 }]),
    router.interface.encodeFunctionData("refundETH"),
  ];
  r = await (await router.multicall(calls, { value: S, gasLimit: 1_500_000 })).wait();
  console.log(`swapped ${ethers.formatEther(S)} HBAR for USDC  ${txLink(r!.hash)}`);
  // send only what this run added, so any balance the owner already held stays with the owner
  const u = (await usdc.balanceOf(owner.address)) - u0;
  const w = (await whbar.balanceOf(owner.address)) - w0;
  r = await (await usdc.transfer(dep.vault, u, { gasLimit: 800_000 })).wait();
  console.log(`${Number(u) / 1e6} USDC -> sleeve  ${txLink(r!.hash)}`);
  r = await (await whbar.transfer(dep.vault, w, { gasLimit: 800_000 })).wait();
  console.log(`${Number(w) / 1e8} WHBAR -> sleeve  ${txLink(r!.hash)}`);
  r = await (await owner.sendTransaction({ to: dep.vault, value: F, gasLimit: 100_000 })).wait();
  console.log(`${ethers.formatEther(F)} HBAR for mint fees -> sleeve  ${txLink(r!.hash)}`);
  Object.assign(dep, { funded: { usdc: Number(u) / 1e6, whbar: Number(w) / 1e8, feeHbar: Number(ethers.formatEther(F)) } });
  save();
}

async function act() {
  const model = modelFromEnv();
  if (!model) throw new Error("set GROQ_API_KEY in .env");
  const m = await readMandate();
  const LIM = m ? { minHalfPct: m.minHalfWidthPct / 100, maxHalfPct: m.maxHalfWidthPct / 100 } : { minHalfPct: RP.minHalfPct, maxHalfPct: RP.maxHalfPct };
  const candles = await recentCandles(24 * 8);
  const i = candles.length - 1;
  const c = candles[i];
  const cur = dep.v1 ?? null; // v1's current range in market ticks, or null before its first move
  const closes = candles.slice(-25).map((x) => x.p);
  const ruleRef = ruleDecide(closes, cur, M, RP);
  const f = buildFeatures({
    candles, i, s: M, current: cur, hoursSinceMove: dep.v1At ? Math.round((c.t - dep.v1At) / 3600) : -1, rule: ruleRef,
    moveCostBps: ((COSTS.mintFeeUsd + COSTS.gasUsd) / CAPITAL_USD) * 1e4,
    feeBpsPerDayInRangeEstimate: feeEstimate(candles, i, M, ruleRef.lower, ruleRef.upper, CAPITAL_USD, RHO),
  });
  // the registered system prompt asks "keep or move"; with no position open, "keep" is meaningless, so the
  // sleeve's first call adds this one disclosed line (the system prompt and its hash are unchanged)
  const OPEN_NOTE = cur ? undefined : "No position is open yet: choose the range to open (answer \"move\").";
  const d = await decide(model, f, c.p, M, LIM, !!cur, OPEN_NOTE);
  const entry: any = {
    type: "decision", w: c.t, manager: "v1", act: d.action, valid: d.valid, err: d.problem ?? null,
    hw: d.answer?.halfWidthPct ?? null, sk: d.answer?.skewPct ?? null, why: (d.answer?.why ?? "").slice(0, 240),
    lo: d.lower ?? null, hi: d.upper ?? null, model: model.name, prompt: PROMPT_HASH.slice(0, 16), note: OPEN_NOTE ?? null,
  };
  console.log(`v1 says ${d.action}${d.valid ? "" : ` (unusable: ${d.problem})`}: "${entry.why}"`);
  if (d.action !== "move") {
    const h = await post(dep.topicId, { ...entry, out: "no move" });
    appendFileSync(LOG, JSON.stringify({ entry, inputs: f, raw: d.raw, hcsSeq: h.seq }) + "\n");
    console.log(`logged to HCS ${dep.topicId} #${h.seq}; nothing to execute`);
    return;
  }
  // map v1's market-tick range onto the testnet pool at the same offsets from the price (as the arena does)
  const agentW = wallet("AGENT_PRIVATE_KEY");
  const v = vault(agentW, dep.vault);
  const pol = await v.policy();
  const mkt = Math.round(priceToTick(c.p, M));
  const tTick = await poolTick(n);
  const sp = n.spec.tickSpacing;
  let lo = snap(tTick + (d.lower! - mkt), sp, "floor");
  let hi = snap(tTick + (d.upper! - mkt), sp, "ceil");
  while (hi - lo < Number(pol.minWidth)) (lo -= sp), (hi += sp);
  const reasonHash = "0x" + sha256(JSON.stringify(entry));
  const pargs = [0, lo, hi, lo, hi, false, reasonHash] as const;
  const prc = await (await v.propose(...pargs, { gasLimit: await gasFor(() => v.propose.estimateGas(...pargs), 700_000n) })).wait();
  let id = -1, outcome = "pending", reason = 0;
  for (const log of prc!.logs) {
    const ev = v.interface.parseLog(log);
    if (!ev) continue;
    if (ev.name === "Proposed") id = Number(ev.args.id);
    if (ev.name === "Rejected") (outcome = "refused"), (reason = Number(ev.args.reason));
  }
  console.log(`proposed #${id} [${lo}, ${hi}] -> ${outcome}${reason ? ` (${REASONS[reason]})` : ""}  ${txLink(prc!.hash)}`);
  const h = await post(dep.topicId, { ...entry, id, poolLo: lo, poolHi: hi, rh: reasonHash, ptx: prc!.hash, out: outcome, why_refused: reason ? REASONS[reason] : null });
  appendFileSync(LOG, JSON.stringify({ entry, id, reasonHash, proposeTx: prc!.hash, outcome, reason, inputs: f, raw: d.raw, hcsSeq: h.seq }) + "\n");
  if (outcome !== "pending") return;
  await sleep((Number(pol.minDelay) + 4) * 1000);
  const fee = await mintFeeTinybar(n);
  const erc = await (await v.execute(id, 0, 0, fee, { gasLimit: await gasFor(() => v.execute.estimateGas(id, 0, 0, fee), 3_000_000n) })).wait();
  let res: any = { type: "refused" };
  for (const log of erc!.logs) {
    const ev = v.interface.parseLog(log);
    if (!ev) continue;
    if (ev.name === "Executed") res = { type: "executed", sn: Number(ev.args.positionSN), liq: ev.args.liquidity.toString(), tick: Number(ev.args.tick) };
    if (ev.name === "Rejected") res = { type: "refused", reason: REASONS[Number(ev.args.reason)], tick: Number(ev.args.tick) };
  }
  console.log(`execute #${id}: ${res.type}${res.reason ? ` (${res.reason})` : ""}  ${txLink(erc!.hash)}`);
  await post(dep.topicId, { ...res, id, etx: erc!.hash });
  if (res.type === "executed") {
    Object.assign(dep, { v1: { lower: d.lower, upper: d.upper }, v1At: c.t });
    (dep.moves ??= []).push({ id, decidedAt: new Date(c.t * 1000).toISOString(), why: entry.why, halfWidthPct: entry.hw, skewPct: entry.sk, proposeTx: prc!.hash, executeTx: erc!.hash, poolRange: [lo, hi] });
    save();
  }
}

const cmd = process.argv[2];
if (cmd === "deploy") await deploy();
else if (cmd === "fund") await fund();
else if (cmd === "act") await act();
else console.log("usage: sleeve.ts deploy | fund [wrap swap fee] | act");
process.exit(0);
