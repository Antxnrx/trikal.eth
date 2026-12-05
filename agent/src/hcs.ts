// Decision log on the Hedera Consensus Service. Each message carries the hash of the previous
// message, so a dropped or edited entry breaks the chain and `npm run verify` reports it.
import { createHash } from "node:crypto";
import { Client, PrivateKey, TopicCreateTransaction, TopicMessageSubmitTransaction, AccountId } from "@hashgraph/sdk";
import { ethers } from "ethers";
import { net, need, type Net } from "./config.js";
import { accountId } from "./hedera.js";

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

/** Last message's hash (from the mirror node), so a restarted agent continues the chain. */
export async function lastHash(topicId: string, n: Net = net()): Promise<string> {
  const r = await fetch(`${n.mirror}/api/v1/topics/${topicId}/messages?order=desc&limit=1`);
  if (!r.ok) return "genesis";
  const j = await r.json();
  const m = j.messages?.[0];
  if (!m) return "genesis";
  return sha256(Buffer.from(m.message, "base64").toString("utf8"));
}

export interface LogEntry {
  type: "genesis" | "decision" | "executed" | "refused" | "held" | "score" | "mode" | "error";
  [k: string]: unknown;
}

const lastPosted = new Map<string, string>(); // the mirror node lags a few seconds behind consensus

export async function post(topicId: string, entry: LogEntry): Promise<{ seq: number; body: string }> {
  const prev = lastPosted.get(topicId) ?? (await lastHash(topicId));
  const body = JSON.stringify({ v: 1, prev, at: new Date().toISOString(), ...entry });
  if (Buffer.byteLength(body) > 1024) throw new Error(`HCS message too long (${Buffer.byteLength(body)} bytes)`);
  const c = await client();
  const tx = await new TopicMessageSubmitTransaction().setTopicId(topicId).setMessage(body).execute(c);
  const rc = await tx.getReceipt(c);
  lastPosted.set(topicId, sha256(body));
  return { seq: Number(rc.topicSequenceNumber), body };
}
