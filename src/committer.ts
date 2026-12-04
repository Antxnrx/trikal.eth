import { createHash } from 'crypto';
import { readFileSync, writeFileSync } from 'fs';
import type { Prediction } from './predictor.js';

export interface CommitRecord {
  hash: string;
  payload: string;
  topicId: string;
  commitSeq: number;
  revealSeq: number;
  hashscanUrl: string;
  timestamp: string;
  mock: boolean;
}

function buildPayload(prediction: Prediction, nonce: string): string {
  return `${prediction.direction}|${prediction.confidence}|${nonce}`;
}

function buildHash(payload: string): string {
  return '0x' + createHash('sha256').update(payload).digest('hex');
}

export async function commit(
  prediction: Prediction,
  nonce: string,
): Promise<{ record: Partial<CommitRecord>; reveal: () => Promise<CommitRecord> }> {
  const payload = buildPayload(prediction, nonce);
  const hash = buildHash(payload);
  const timestamp = new Date().toISOString();

  if (process.env.HEDERA_ACCOUNT_ID && process.env.HEDERA_PRIVATE_KEY) {
    return commitToHCS(hash, payload, timestamp);
  }

  // Mock mode — no Hedera creds
  const commitSeq = Math.floor(Math.random() * 900) + 100;
  const record: Partial<CommitRecord> = {
    hash,
    topicId: 'MOCK (add HEDERA_ACCOUNT_ID + HEDERA_PRIVATE_KEY to .env)',
    commitSeq,
    hashscanUrl: 'https://hashscan.io/testnet — enabled with real creds',
    timestamp,
    mock: true,
  };

  const reveal = async (): Promise<CommitRecord> => ({
    ...record,
    payload,
    revealSeq: commitSeq + 2,
  } as CommitRecord);

  return { record, reveal };
}

const STATE_FILE = new URL('../../.trikal-state.json', import.meta.url).pathname;

function loadSavedTopicId(): string | null {
  try {
    const s = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
    return s.topicId ?? null;
  } catch {
    return null;
  }
}

function saveTopicId(id: string) {
  try {
    writeFileSync(STATE_FILE, JSON.stringify({ topicId: id }, null, 2));
  } catch {
    // non-fatal
  }
}

async function commitToHCS(hash: string, payload: string, timestamp: string) {
  const { Client, TopicMessageSubmitTransaction, TopicCreateTransaction, AccountId, PrivateKey } =
    await import('@hashgraph/sdk');

  const client = Client.forTestnet();
  client.setOperator(
    AccountId.fromString(process.env.HEDERA_ACCOUNT_ID!),
    PrivateKey.fromString(process.env.HEDERA_PRIVATE_KEY!),
  );

  let topicId = process.env.HEDERA_TOPIC_ID?.trim() || loadSavedTopicId();
  if (!topicId) {
    const tx = await new TopicCreateTransaction()
      .setTopicMemo('trikal.eth prediction log')
      .execute(client);
    const receipt = await tx.getReceipt(client);
    topicId = receipt.topicId!.toString();
    saveTopicId(topicId);
    console.log(`\n  ✦ Created HCS topic: ${topicId} (saved to .trikal-state)`);
  }

  const commitTx = await new TopicMessageSubmitTransaction()
    .setTopicId(topicId)
    .setMessage(JSON.stringify({ type: 'commit', hash, timestamp }))
    .execute(client);
  const commitReceipt = await commitTx.getReceipt(client);
  const commitSeq = commitReceipt.topicSequenceNumber?.toNumber() ?? 0;

  const record: Partial<CommitRecord> = {
    hash,
    topicId,
    commitSeq,
    hashscanUrl: `https://hashscan.io/testnet/topic/${topicId}`,
    timestamp,
    mock: false,
  };

  const reveal = async (): Promise<CommitRecord> => {
    const revealTx = await new TopicMessageSubmitTransaction()
      .setTopicId(topicId!)
      .setMessage(JSON.stringify({ type: 'reveal', payload, timestamp }))
      .execute(client);
    const revealReceipt = await revealTx.getReceipt(client);
    return {
      ...record,
      payload,
      revealSeq: revealReceipt.topicSequenceNumber?.toNumber() ?? 0,
    } as CommitRecord;
  };

  return { record, reveal };
}
