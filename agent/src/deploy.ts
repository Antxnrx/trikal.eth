// Deploys TrikalArena (three strategies: rule, v1, v2) to the network in TRIKAL_NETWORK, associates
// its tokens and the LP NFT, and creates the HCS decision topic. Writes deployments/<network>.json.
// Run: npm run deploy:vault        (needs OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, SCORER_PRIVATE_KEY)
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { ethers } from "ethers";
import { net, need, defaultPolicy } from "./config.js";
import { wallet, vaultArtifact, txLink, accountId } from "./hedera.js";
import { createTopic, post } from "./hcs.js";
import { PROMPT_HASH } from "./brain.js";
import { TIMING_PROMPT_HASH } from "./timing.js";
import { STRATEGIES, SCORE_UNIT } from "./scoring.js";

const HANDOVER = { N: 12, M: 100, P: 3 }; // registered in commit 715303f, deployed because test 3 passed its rule

const n = net();
const owner = wallet("OWNER_PRIVATE_KEY");
const agent = new ethers.Wallet(need("AGENT_PRIVATE_KEY")).address;
const scorer = new ethers.Wallet(need("SCORER_PRIVATE_KEY")).address;
const out = `deployments/${n.name}.json`;
const prev = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : {};

const bal = await owner.provider!.getBalance(owner.address);
console.log(`owner ${owner.address} balance ${ethers.formatEther(bal)} HBAR on ${n.name}`);
if (bal === 0n) throw new Error("owner has no HBAR");

let vaultAddr: string = prev.vault;
if (!vaultAddr || process.argv.includes("--new")) {
  const { abi, bytecode } = vaultArtifact();
  // test 3 (replay/data/preregistration-v3.json): N = 12 windows, margin 100 bps, 3 windows in a row
  const policy = { ...defaultPolicy(n.spec), scoreWindows: HANDOVER.N };
  const f = new ethers.ContractFactory(abi, bytecode, owner);
  const c = await f.deploy(n.npm, n.pool, n.usdc.evm, n.whbar.evm, n.fee, n.spec.tickSpacing, agent, scorer, policy, STRATEGIES.length, { gasLimit: 5_000_000 });
  const rc = await c.deploymentTransaction()!.wait();
  vaultAddr = await c.getAddress();
  console.log(`vault ${vaultAddr}  ${txLink(rc!.hash)}`);
  Object.assign(prev, { kind: "TrikalArena", strategies: STRATEGIES, vault: vaultAddr, deployTx: rc!.hash, policy, deployedAt: new Date().toISOString() });
  delete prev.associateTx;
  delete prev.handoverTx;
  delete prev.topicId;
  delete prev.vaultAccountId;
  writeFileSync(out, JSON.stringify(prev, null, 1)); // saved before the next step, so a failure never loses the vault
}
if (!prev.associateTx) {
  // each HTS association costs about 705k gas on testnet (measured), so 3 need more than 2M
  const v = new ethers.Contract(vaultAddr, vaultArtifact().abi, owner);
  const a = await (await v.associate([n.usdc.evm, n.whbar.evm, n.lpNft.evm], { gasLimit: 3_000_000 })).wait();
  console.log(`associated USDC, WHBAR, LP NFT  ${txLink(a!.hash)}`);
  prev.associateTx = a!.hash;
  writeFileSync(out, JSON.stringify(prev, null, 1));
}
if (!prev.handoverTx) {
  const v = new ethers.Contract(vaultAddr, vaultArtifact().abi, owner);
  const h = await (await v.setHandover(HANDOVER.M * SCORE_UNIT, HANDOVER.P, { gasLimit: 200_000 })).wait();
  console.log(`sticky handover on: margin ${HANDOVER.M} bps, ${HANDOVER.P} windows in a row, over ${HANDOVER.N} windows  ${txLink(h!.hash)}`);
  Object.assign(prev, { handover: HANDOVER, handoverTx: h!.hash });
  writeFileSync(out, JSON.stringify(prev, null, 1));
}
prev.vaultAccountId = prev.vaultAccountId ?? (await accountId(vaultAddr));
if (!prev.topicId) {
  prev.topicId = await createTopic(`trikal arena ${n.name} vault ${vaultAddr}`);
  const g = await post(prev.topicId, { type: "genesis", kind: "TrikalArena", vault: vaultAddr, network: n.name, strategies: STRATEGIES, prompts: { v1: PROMPT_HASH, v2: TIMING_PROMPT_HASH }, firstLeader: "rule", handover: prev.handover, agent, scorer });
  console.log(`HCS topic ${prev.topicId} (genesis seq ${g.seq})`);
}
Object.assign(prev, { network: n.name, chainId: n.chainId, owner: owner.address, agent, scorer, pool: n.pool, npm: n.npm });
writeFileSync(out, JSON.stringify(prev, null, 1));
console.log(`wrote ${out}. Next: npm run fund`);
process.exit(0); // the Hedera SDK client keeps sockets open
