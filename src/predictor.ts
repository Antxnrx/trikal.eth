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
    model: 'llama-3.3-70b-versatile',
    max_tokens: 120,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'You are a DeFi trading agent. Respond only with valid JSON. No extra text.',
      },
      {
        role: 'user',
        content: `Predict HBAR/USD short-term direction (next 5–10 seconds).

Pool State:
- Price: $${snapshot.price.toFixed(5)}
- 24h change: ${snapshot.change24h.toFixed(2)}%
- 24h volume: $${(snapshot.volume24h / 1_000_000).toFixed(1)}M
- Buy pressure: ${snapshot.buyPressure.toFixed(2)} (0=heavy sells, 1=heavy buys)

Respond with exactly:
{"direction":"UP","confidence":0.65,"reasoning":"one sentence"}

direction: UP, DOWN, or FLAT. confidence: 0.0 to 1.0.`,
      },
    ],
  });

  const text = response.choices[0].message.content ?? '{}';
  return JSON.parse(text) as Prediction;
}
