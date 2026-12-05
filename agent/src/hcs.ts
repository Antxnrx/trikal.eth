// Decision log on the Hedera Consensus Service. Each message carries the hash of the previous
// message, so a dropped or edited entry breaks the chain and `npm run verify` reports it.
import { createHash } from "node:crypto";
import { Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction, AccountId } from "@hashgraph/sdk";
import { ethers } from "ethers";
import { net, need, type Net } from "./config.js";
import { accountId } from "./hedera.js";
import { reassemble } from "./scoring.js";

let cached: Client | null = null;
export async function client(n: Net = net()): Promise<Client> {
  if (cached) return cached;
  const key = need("AGENT_PRIVATE_KEY");
  const id = process.env.AGENT_ACCOUNT_ID ?? (await accountId(new ethers.Wallet(key).address, n));
  if (!id) throw new Error("agent account not found on the mirror node: fund it with HBAR first");
  const c = n.name === "mainnet" ? Client.forMainnet() : Client.forTestnet();
  c.setOperator(AccountId.fromString(id), PrivateKey.fromStringECDSA(key));
  cached = c;
  return c;
}

export async function createTopic(memo: string): Promise<string> {
  const c = await client();
  const key = PrivateKey.fromStringECDSA(need("AGENT_PRIVATE_KEY"));
  const tx = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey).execute(c);
  const rc = await tx.getReceipt(c);
  return rc.topicId!.toString();
}

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Last whole message's hash and sequence number (from the mirror node), so a restarted agent continues the chain. */
export async function lastMessage(topicId: string, n: Net = net()): Promise<{ hash: string; seq: number }> {
  const r = await fetch(`${n.mirror}/api/v1/topics/${topicId}/messages?order=desc&limit=25`);
  if (!r.ok) throw new Error(`mirror node ${r.status} reading topic ${topicId}`);
  const j = await r.json();
  const whole = reassemble([...(j.messages ?? [])].reverse()); // a chunked message is only whole once all chunks are in
  const m = whole.at(-1);
  if (!m) return { hash: "genesis", seq: 0 };
  return { hash: sha256(m.body), seq: m.seq };
}
export const lastHash = async (topicId: string, n: Net = net()) => (await lastMessage(topicId, n)).hash;

export interface LogEntry {
  type: "genesis" | "decision" | "executed" | "refused" | "held" | "score" | "mode" | "error" | "test";
  [k: string]: unknown;
}

// What this process posted last. The mirror node lags a few seconds behind consensus, so right after
// our own post it may not show it yet; but another writer (a break test, a restarted agent) may have
// posted since. Use whichever is newer, by sequence number.
const lastPosted = new Map<string, { hash: string; seq: number }>();

export async function post(topicId: string, entry: LogEntry): Promise<{ seq: number; body: string }> {
  const mine = lastPosted.get(topicId);
  const mirror = await lastMessage(topicId);
  const prev = mine && mine.seq >= mirror.seq ? mine.hash : mirror.hash;
  const body = JSON.stringify({ v: 1, prev, at: new Date().toISOString(), ...entry });
  // up to 4 HCS chunks of 1024 bytes; readers put them back together (scoring.ts reassemble)
  if (Buffer.byteLength(body) > 4000) throw new Error(`HCS message too long (${Buffer.byteLength(body)} bytes)`);
  const c = await client();
  const txs = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(body).setMaxChunks(4).executeAll(c);
  let seq = 0;
  for (const tx of txs) seq = Math.max(seq, Number((await tx.getReceipt(c)).topicSequenceNumber));
  lastPosted.set(topicId, { hash: sha256(body), seq });
  return { seq, body };
}
