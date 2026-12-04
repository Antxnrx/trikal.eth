import OpenAI from 'openai';
import type { PoolSnapshot } from './market.js';

export interface Prediction {
  direction: 'UP' | 'DOWN' | 'FLAT';
  confidence: number;
  reasoning: string;
}

const client = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: 'https://api.groq.com/openai/v1',
});

export async function predict(snapshot: PoolSnapshot): Promise<Prediction> {
  const response = await client.chat.completions.create({
    model: 'qwen/qwen3.8-27b',
    max_tokens: 120,
    messages: [
      {
        role: 'system',
        content:
          'You are a DeFi trading agent. Respond only with valid JSON. No extra text.',
      },
      {
        role: 'user',
        content: `Predict HBAR/USD price direction over the NEXT 10 SECONDS only.

Current snapshot:
- Price: $${snapshot.price.toFixed(6)}
- Recent prices (oldest→newest): ${snapshot.recentPrices.map(p => '$' + p.toFixed(6)).join(' → ')}
- Short-term change (last ${snapshot.recentPrices.length} obs): ${snapshot.shortTermChange >= 0 ? '+' : ''}${snapshot.shortTermChange.toFixed(4)}%
- 24h change: ${snapshot.change24h.toFixed(2)}%
- Buy pressure: ${snapshot.buyPressure.toFixed(2)} (0=heavy sells, 1=heavy buys)

Focus on the recent price series, not the 24h change. Is momentum accelerating, decelerating, or flat?

Respond with exactly:
{"direction":"UP","confidence":0.65,"reasoning":"one sentence about the micro trend"}

direction: UP, DOWN, or FLAT. confidence: 0.0 to 1.0.`,
      },
    ],
  });

  const text = response.choices[0].message.content ?? '';
  const match = text.match(/\{[^{}]*"direction"[^{}]*\}/);
  if (!match) throw new Error(`Unparseable response: ${text.slice(0, 100)}`);
  return JSON.parse(match[0]) as Prediction;
}
