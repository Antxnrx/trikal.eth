// Bloxchain governed account on Sepolia. It holds trikal's ENS write rights, so the rules of who
// may change what are enforced on-chain:
//   scorer  -> may write the score at once (one signature, through TrikalScoreWriter: one ENS key only)
//   agent   -> may change nothing (its attempts are mined and refused on-chain)
//   owner   -> may change the mandate only through a 1-day time lock (request, wait, approve or cancel)
//
// Run step by step (each step records its transaction hashes in deployments/governed.json):
//   tsx agent/src/governed.ts fund-roles | mint | configure | score "<text>" | reject-agent | reject-target
//                            | request-mandate "<json>" | early-approve | approve | cancel | status
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  toHex,
  toFunctionSelector,
  encodeFunctionData,
  parseAbi,
  decodeErrorResult,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import "dotenv/config";
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import {
  BasicFactory,
  GuardController,
  RuntimeRBAC,
  EngineBlox,
  MetaTransactionSigner,
  TxAction,
  resolveOfficialNetwork,
  getOfficialBasicMint,
  getOfficialAddress,
  basicFactorySendGasLimit,
  metaTxDeadlineFor,
  GuardConfigActionType,
  RoleConfigActionType,
  encodeRegisterFunction,
  encodeAddTargetToWhitelist,
  guardConfigBatchExecutionParams,
  encodeCreateRole,
  encodeAddWallet,
  encodeAddFunctionToRole,
  roleConfigBatchExecutionParams,
  createBitmapFromActions,
  getBitValue,
  GUARD_CONTROLLER_FUNCTION_SELECTORS as GC,
  GUARD_CONTROLLER_OPERATION_TYPES as GC_OP,
  RUNTIME_RBAC_FUNCTION_SELECTORS as RB,
  RUNTIME_RBAC_OPERATION_TYPES as RB_OP,
  txIdFromReceipt,
  readInnerOutcomes,
  ALL_ERROR_ABI,
  extractRevertData,
} from "@bloxchain/sdk";
import { basicFactoryAbi } from "@bloxchain/sdk/abi";

const OUT = "deployments/governed.json";
const RPC = process.env.SEPOLIA_RPC ?? "https://ethereum-sepolia-rpc.publicnode.com";
const key = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`missing ${n} in .env`);
  return privateKeyToAccount(v as Hex);
};
const owner = key("OWNER_PRIVATE_KEY");
const bcast = key("BROADCASTER_PRIVATE_KEY");
const recovery = key("RECOVERY_PRIVATE_KEY");
const scorer = key("SCORER_PRIVATE_KEY");
const agent = key("AGENT_PRIVATE_KEY");
const PK = new Map<string, Hex>([
  [owner.address, process.env.OWNER_PRIVATE_KEY as Hex],
  [scorer.address, process.env.SCORER_PRIVATE_KEY as Hex],
  [agent.address, process.env.AGENT_PRIVATE_KEY as Hex],
]);

const pub = createPublicClient({ chain: sepolia, transport: http(RPC) }) as PublicClient;
const W = (a: PrivateKeyAccount) => createWalletClient({ account: a, chain: sepolia, transport: http(RPC) });
const net = resolveOfficialNetwork(official as any, sepolia.id);
const { factory } = getOfficialBasicMint(net);
const GCD = getOfficialAddress(net, "GuardControllerDefinitions");
const RBD = getOfficialAddress(net, "RuntimeRBACDefinitions");

const SIG_SET_TEXT = "setText(bytes,string,string)";
const SIG_SET_SCORE = "setScore(string)";
const SEL_TEXT = toFunctionSelector(SIG_SET_TEXT);
const SEL_SCORE = toFunctionSelector(SIG_SET_SCORE);
const OP_TEXT = keccak256(toHex("TRIKAL_MANDATE"));
const OP_SCORE = keccak256(toHex("TRIKAL_SCORE"));
const SCORER = keccak256(toHex("TRIKAL_SCORER"));
const AGENT = keccak256(toHex("TRIKAL_AGENT"));
const BATCH_GAS = 20_000_000n; // the SDK's default envelopes are too low for multi-action batches
const bits = (a: TxAction[]) => getBitValue(createBitmapFromActions(a));
const params = (data: Hex) => ("0x" + data.slice(10)) as Hex; // calldata without the selector
const writerAbi = parseAbi(["function setScore(string value)"]);
const resolverAbi = parseAbi(["function setText(bytes name, string key, string value)"]);
const link = (h: string) => `https://sepolia.etherscan.io/tx/${h}`;

const state: any = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { txs: {} };
const ens: any = existsSync("deployments/ens.json") ? JSON.parse(readFileSync("deployments/ens.json", "utf8")) : {};
const save = () => writeFileSync(OUT, JSON.stringify(state, null, 1));
const record = (k: string, h: string, note: string) => {
  state.txs[k] = { hash: h, note, at: new Date().toISOString() };
  save();
  console.log(`${k}: ${note}\n  ${link(h)}`);
};
const acct = (): Address => {
  if (!state.account) throw new Error("run `mint` first");
  return state.account;
};

async function sign(who: PrivateKeyAccount, o: { handler: Hex; target: Address; opType: Hex; sel: Hex; params: Hex; gas: bigint }) {
  const a = acct();
  const gc = new GuardController(pub, undefined, a, sepolia);
  const p = await gc.createMetaTxParams(a, o.handler, TxAction.SIGN_META_REQUEST_AND_APPROVE, await metaTxDeadlineFor(pub, 3600n), 0n, who.address);
  const s = new MetaTransactionSigner(pub, undefined, a, sepolia);
  const u = await s.createUnsignedMetaTransactionForNew(
    { requester: who.address, target: o.target, value: 0n, gasLimit: o.gas, operationType: o.opType, executionSelector: o.sel, executionParams: o.params } as any,
    p,
  );
  return s.signMetaTransaction(u, who.address, PK.get(who.address)!);
}

/** Simulate first to name the error, then mine the call anyway so the refusal is on-chain. */
async function mineRefusal(label: string, send: () => Promise<{ hash: Hex }>, simulate: () => Promise<unknown>) {
  let name = "unknown";
  try {
    await simulate();
    name = "NOT REFUSED (simulation passed)";
  } catch (e) {
    const data = extractRevertData(e);
    if (data) {
      try {
        const d = decodeErrorResult({ abi: ALL_ERROR_ABI as any, data });
        name = `${d.errorName}(${(d.args ?? []).map(String).join(", ")})`;
      } catch {}
    }
  }
  const r = await send();
  const rc = await pub.waitForTransactionReceipt({ hash: r.hash });
  record(label, r.hash, `mined with status ${rc.status}; expected refusal: ${name}`);
}

/**
 * Gas for the inner call the governed account makes. Writing a text record costs about 20k gas per
 * 32 bytes, so a fixed limit fails on longer scores (a 150-character score needed ~642k). Estimate it
 * from the account's own address, plus 30%.
 */
async function innerGas(target: Address, data: Hex): Promise<bigint> {
  try {
    return ((await pub.estimateGas({ account: acct(), to: target, data })) * 13n) / 10n;
  } catch {
    return 1_500_000n;
  }
}

const steps: Record<string, (arg?: string) => Promise<void>> = {
  // the owner pays gas for the broadcaster (submits meta-transactions) and the agent (its refused direct call)
  async "fund-roles"(eth = "0.004") {
    const { parseEther } = await import("viem");
    for (const [name, to] of [["broadcaster", bcast.address], ["agent", agent.address]] as const) {
      const hash = await W(owner).sendTransaction({ to, value: parseEther(eth) } as any);
      await pub.waitForTransactionReceipt({ hash });
      record(`fund-${name}`, hash, `owner sent ${eth} ETH to the ${name}`);
    }
  },

  async mint() {
    if (state.account) return console.log(`already minted: ${state.account}`);
    // the owner sends its own mint (the factory requires msg.sender == owner); no SDK simulation,
    // because public RPCs cap eth_call gas below the ~77M the mint uses on Sepolia
    const hash = await W(owner).writeContract({
      address: factory,
      abi: basicFactoryAbi as any,
      functionName: "cloneBlox",
      args: [owner.address, bcast.address, recovery.address, 86_400n],
      gas: basicFactorySendGasLimit(net),
    } as any);
    const rc = await pub.waitForTransactionReceipt({ hash });
    state.account = new BasicFactory(pub, W(owner) as any, factory, sepolia).cloneAddressFromReceipt(rc as any);
    Object.assign(state, { factory, owner: owner.address, broadcaster: bcast.address, recovery: recovery.address, scorer: scorer.address, agent: agent.address, timeLockSec: 86400 });
    record("mint", hash, `governed account ${state.account} (1-day time lock)`);
  },

  async configure() {
    const writer: Address = ens.scoreWriter;
    const resolver: Address = ens.resolver;
    if (!writer || !resolver) throw new Error("deployments/ens.json needs scoreWriter and resolver (run the ENS setup first)");
    const a = acct();
    const guard = [
      { actionType: GuardConfigActionType.REGISTER_FUNCTION, data: encodeRegisterFunction(pub, GCD, SIG_SET_SCORE, "TRIKAL_SCORE", [TxAction.SIGN_META_REQUEST_AND_APPROVE, TxAction.EXECUTE_META_REQUEST_AND_APPROVE]) },
      // the mandate: time-delay actions only, no meta-approve, so the delay cannot be skipped
      { actionType: GuardConfigActionType.REGISTER_FUNCTION, data: encodeRegisterFunction(pub, GCD, SIG_SET_TEXT, "TRIKAL_MANDATE", [TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.EXECUTE_TIME_DELAY_CANCEL]) },
      { actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub, GCD, SEL_SCORE, writer) },
      { actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub, GCD, SEL_TEXT, resolver) },
    ];
    if (!state.txs.guard) {
      const g = await sign(owner, { handler: GC.GUARD_CONFIG_BATCH_META_SELECTOR, target: a, opType: GC_OP.CONTROLLER_CONFIG_BATCH, sel: GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, params: guardConfigBatchExecutionParams(pub, GCD, guard), gas: BATCH_GAS });
      const r = await new GuardController(pub, W(bcast) as any, a, sepolia).guardConfigBatchRequestAndApprove(g, { from: bcast.address, gas: BATCH_GAS });
      await inner(r.hash);
      record("guard", r.hash, "registered setScore (scorer, one signature) and setText (owner, time lock only); whitelisted the score writer and the resolver");
    }
    const fn = (role: Hex, sel: Hex, acts: TxAction[]) => ({
      actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
      data: encodeAddFunctionToRole(pub, RBD, role, { functionSelector: sel, grantedActionsBitmap: bits(acts), handlerForSelectors: [sel] }),
    });
    const roles = [
      { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(pub, RBD, "TRIKAL_SCORER", 1n) },
      { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(pub, RBD, SCORER, scorer.address) },
      { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(pub, RBD, "TRIKAL_AGENT", 1n) },
      { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(pub, RBD, AGENT, agent.address) }, // a role with no grants at all
      fn(SCORER, SEL_SCORE, [TxAction.SIGN_META_REQUEST_AND_APPROVE]),
      fn(SCORER, GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, [TxAction.SIGN_META_REQUEST_AND_APPROVE]),
      fn(EngineBlox.BROADCASTER_ROLE as Hex, SEL_SCORE, [TxAction.EXECUTE_META_REQUEST_AND_APPROVE]),
      fn(EngineBlox.OWNER_ROLE as Hex, SEL_TEXT, [TxAction.EXECUTE_TIME_DELAY_REQUEST, TxAction.EXECUTE_TIME_DELAY_APPROVE, TxAction.EXECUTE_TIME_DELAY_CANCEL]),
    ];
    if (!state.txs.roles) {
      const m = await sign(owner, { handler: RB.ROLE_CONFIG_BATCH_META_SELECTOR, target: a, opType: RB_OP.ROLE_CONFIG_BATCH, sel: RB.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, params: roleConfigBatchExecutionParams(pub, RBD, roles), gas: BATCH_GAS });
      const r = await new RuntimeRBAC(pub, W(bcast) as any, a, sepolia).roleConfigBatchRequestAndApprove(m, { from: bcast.address, gas: BATCH_GAS });
      await inner(r.hash);
      record("roles", r.hash, "roles: TRIKAL_SCORER (setScore, one signature), TRIKAL_AGENT (nothing); owner may change setText only through the time lock");
    }
  },

  // whitelist each agent name's score writer for setScore (function and roles already registered)
  async "add-writers"() {
    const writers: Record<string, Address> = ens.agentWriters ?? {};
    const todo = Object.entries(writers).filter(([id]) => !state.txs[`guard-writer-${id}`]);
    if (!todo.length) return console.log("all agent writers already whitelisted");
    const a = acct();
    const guard = todo.map(([, w]) => ({ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(pub, GCD, SEL_SCORE, w) }));
    const g = await sign(owner, { handler: GC.GUARD_CONFIG_BATCH_META_SELECTOR, target: a, opType: GC_OP.CONTROLLER_CONFIG_BATCH, sel: GC.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR, params: guardConfigBatchExecutionParams(pub, GCD, guard), gas: BATCH_GAS });
    const r = await new GuardController(pub, W(bcast) as any, a, sepolia).guardConfigBatchRequestAndApprove(g, { from: bcast.address, gas: BATCH_GAS });
    await inner(r.hash);
    for (const [id] of todo) state.txs[`guard-writer-${id}`] = { hash: r.hash, note: `whitelisted the score writer for ${id}.trikal.eth (setScore only)` };
    save();
    console.log(`guard: whitelisted ${todo.map(([id]) => id).join(", ")}  https://sepolia.etherscan.io/tx/${r.hash}`);
  },

  // the scorer writes one agent's score into <id>.trikal.eth (one signature, through the governed account)
  async "score-agent"(arg = "") {
    const [id, ...rest] = arg.split(" ");
    const target: Address | undefined = ens.agentWriters?.[id];
    if (!target) throw new Error(`no score writer for ${id}`);
    const v = rest.join(" ");
    const a = acct();
    const call = encodeFunctionData({ abi: writerAbi, functionName: "setScore", args: [v] });
    const m = await sign(scorer, { handler: GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, target, opType: OP_SCORE, sel: SEL_SCORE, params: params(call), gas: await innerGas(target, call) });
    const r = await new GuardController(pub, W(bcast) as any, a, sepolia).requestAndApproveExecution(m, { from: bcast.address, gas: 4_000_000n });
    const outcomes = await inner(r.hash);
    // keep the first one as a labelled example; later updates go to a short log
    if (!state.txs[`allowed-score-${id}`]) record(`allowed-score-${id}`, r.hash, `ALLOWED: scorer wrote ${id}.trikal.eth trikal.score = "${v}" (${outcomes})`);
    else {
      state.scoreLog = [...(state.scoreLog ?? []), { id, hash: r.hash, value: v, at: new Date().toISOString() }].slice(-60);
      save();
      console.log(`${id}.trikal.eth trikal.score = "${v}" (${outcomes})  https://sepolia.etherscan.io/tx/${r.hash}`);
    }
  },

  async score(text = "") {
    const v = text || `ai=? rule=? mode=? at ${new Date().toISOString()}`;
    const a = acct();
    const call = encodeFunctionData({ abi: writerAbi, functionName: "setScore", args: [v] });
    const m = await sign(scorer, { handler: GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, target: ens.scoreWriter, opType: OP_SCORE, sel: SEL_SCORE, params: params(call), gas: await innerGas(ens.scoreWriter, call) });
    const r = await new GuardController(pub, W(bcast) as any, a, sepolia).requestAndApproveExecution(m, { from: bcast.address, gas: 4_000_000n });
    const outcomes = await inner(r.hash);
    // the first one stays as a labelled example on the page; later updates go to a short log
    if (!state.txs["allowed-score-1"]) record("allowed-score-1", r.hash, `ALLOWED: scorer wrote trikal.score = "${v}" (${outcomes})`);
    else {
      state.scoreLog = [...(state.scoreLog ?? []), { id: "trikal.eth", hash: r.hash, value: v, at: new Date().toISOString() }].slice(-60);
      save();
      console.log(`trikal.eth trikal.score = "${v}" (${outcomes})  ${link(r.hash)}`);
    }
  },

  // REJECTED 1: the agent asks the account to change its own mandate -> NoPermission(agent)
  async "reject-agent"() {
    const a = acct();
    const data = encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [ens.dnsName, "trikal.mandate", '{"v":1,"maxHalfWidthPct":25}'] });
    const gc = new GuardController(pub, W(agent) as any, a, sepolia);
    await mineRefusal(
      "rejected-agent-mandate",
      () => gc.executeWithTimeLock(ens.resolver, 0n, SEL_TEXT, params(data), 500_000n, OP_TEXT, { from: agent.address, gas: 3_000_000n, simulationMode: "skip" } as any),
      () => pub.simulateContract({ account: agent, address: a, abi: (gc as any).abi, functionName: "executeWithTimeLock", args: [ens.resolver, 0n, SEL_TEXT, params(data), 500_000n, OP_TEXT] }),
    );
  },

  // REJECTED 2: the scorer's one allowed function, pointed at another contract -> TargetNotWhitelisted
  async "reject-target"() {
    const a = acct();
    const m = await sign(scorer, { handler: GC.REQUEST_AND_APPROVE_EXECUTION_SELECTOR as Hex, target: agent.address, opType: OP_SCORE, sel: SEL_SCORE, params: params(encodeFunctionData({ abi: writerAbi, functionName: "setScore", args: ["x"] })), gas: 500_000n });
    const gc = new GuardController(pub, W(bcast) as any, a, sepolia);
    await mineRefusal(
      "rejected-scorer-other-target",
      () => gc.requestAndApproveExecution(m, { from: bcast.address, gas: 4_000_000n, simulationMode: "skip" } as any),
      () => pub.simulateContract({ account: bcast, address: a, abi: (gc as any).abi, functionName: "requestAndApproveExecution", args: [m] }),
    );
  },

  async "request-mandate"(mandate = "") {
    const a = acct();
    const v = mandate || readFileSync("ens/mandate.json", "utf8").trim();
    const data = encodeFunctionData({ abi: resolverAbi, functionName: "setText", args: [ens.dnsName, "trikal.mandate", v] });
    const gc = new GuardController(pub, W(owner) as any, a, sepolia);
    const r = await gc.executeWithTimeLock(ens.resolver, 0n, SEL_TEXT, params(data), 500_000n, OP_TEXT, { from: owner.address, gas: 3_000_000n });
    const rc = await r.wait();
    state.mandateTxId = String(txIdFromReceipt(rc as any));
    const t = await gc.getTransaction(BigInt(state.mandateTxId));
    state.mandateReleaseTime = Number((t as any).releaseTime);
    record("mandate-request", r.hash, `owner requested a mandate change; pending until ${new Date(state.mandateReleaseTime * 1000).toISOString()} (txId ${state.mandateTxId})`);
  },

  async "early-approve"() {
    const a = acct();
    const gc = new GuardController(pub, W(owner) as any, a, sepolia);
    await mineRefusal(
      "rejected-early-approve",
      () => gc.approveTimeLockExecution(BigInt(state.mandateTxId), { from: owner.address, gas: 3_000_000n, simulationMode: "skip" } as any),
      () => pub.simulateContract({ account: owner, address: a, abi: (gc as any).abi, functionName: "approveTimeLockExecution", args: [BigInt(state.mandateTxId)] }),
    );
  },

  async approve() {
    const gc = new GuardController(pub, W(owner) as any, acct(), sepolia);
    const r = await gc.approveTimeLockExecution(BigInt(state.mandateTxId), { from: owner.address, gas: 3_000_000n });
    record("mandate-approved", r.hash, `owner approved the mandate change after the time lock (${await inner(r.hash)})`);
  },

  async cancel() {
    const gc = new GuardController(pub, W(owner) as any, acct(), sepolia);
    const r = await gc.cancelTimeLockExecution(BigInt(state.mandateTxId), { from: owner.address, gas: 3_000_000n });
    record("mandate-cancelled", r.hash, "owner cancelled the pending mandate change");
  },

  async status() {
    console.log(JSON.stringify({ account: state.account, txs: Object.fromEntries(Object.entries(state.txs).map(([k, v]: any) => [k, `${v.note} ${link(v.hash)}`])) }, null, 1));
  },
};

async function inner(hash: Hex): Promise<string> {
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error(`transaction reverted: ${link(hash)}`);
  const outs = readInnerOutcomes(rc as any) as any[];
  const names = outs.map((o) => o.statusName ?? o.status).join(",");
  if (outs.length && !outs.some((o) => o.statusName === "COMPLETED")) throw new Error(`inner execution did not complete (${names}): ${link(hash)}`);
  return names || "no inner outcome";
}

const [cmd, arg] = process.argv.slice(2);
if (!steps[cmd]) {
  console.log(`steps: ${Object.keys(steps).join(" | ")}`);
  process.exit(1);
}
await steps[cmd](arg);
