import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: 'https://api.groq.com/openai/v1',
});

for (const model of ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b', 'allam-2-7b']) {
  try {
    const r = await client.chat.completions.create({
      model,
      max_tokens: 50,
      messages: [{ role: 'user', content: 'Reply with: {"ok":true}' }],
    });
    console.log(`${model}: ${JSON.stringify(r.choices[0].message.content)}`);
  } catch (e: any) {
    console.log(`${model}: ERROR — ${e.message?.slice(0, 80)}`);
  }
}
