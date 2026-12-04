import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.GROQ_API_KEY,
  baseURL: 'https://api.groq.com/openai/v1',
});

const models = await client.models.list();
models.data
  .map((m) => m.id)
  .sort()
  .forEach((id) => console.log(id));
