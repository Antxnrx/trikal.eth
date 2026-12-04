export interface PoolSnapshot {
  price: number;
  change24h: number;
  volume24h: number;
  buyPressure: number;
  recentPrices: number[];   // last N observations, oldest first
  shortTermChange: number;  // % change over recent window
  timestamp: number;
}

const COINGECKO =
  'https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true';

let lastFetch = 0;
let cached: { price: number; change24h: number; volume24h: number } | null = null;

async function fetchRaw() {
  const now = Date.now();
  // Cache for 20s to avoid rate limits
  if (cached && now - lastFetch < 20_000) return cached;

  const res = await fetch(COINGECKO);
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const data = (await res.json()) as Record<string, Record<string, number>>;
  const hbar = data['hedera-hashgraph'];
  cached = { price: hbar.usd, change24h: hbar.usd_24h_change, volume24h: hbar.usd_24h_vol };
  lastFetch = now;
  return cached;
}

const priceHistory: number[] = [];
const HISTORY_SIZE = 6;

export async function fetchPoolSnapshot(): Promise<PoolSnapshot> {
  const raw = await fetchRaw();

  priceHistory.push(raw.price);
  if (priceHistory.length > HISTORY_SIZE) priceHistory.shift();

  const oldest = priceHistory[0];
  const shortTermChange = oldest ? ((raw.price - oldest) / oldest) * 100 : 0;
  const buyPressure = Math.max(0.1, Math.min(0.9, 0.5 + (raw.change24h / 100) * 2));

  return {
    price: raw.price,
    change24h: raw.change24h,
    volume24h: raw.volume24h,
    buyPressure,
    recentPrices: [...priceHistory],
    shortTermChange,
    timestamp: Date.now(),
  };
}

// Expose for outcome check — no extra API call needed
export async function checkOutcome(before: number): Promise<{ price: number; delta: number; direction: 'UP' | 'DOWN' | 'FLAT' }> {
  const raw = await fetchRaw();
  const delta = ((raw.price - before) / before) * 100;
  const direction = delta > 0.001 ? 'UP' : delta < -0.001 ? 'DOWN' : 'FLAT';
  return { price: raw.price, delta, direction };
}
