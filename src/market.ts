export interface PoolSnapshot {
  price: number;
  change24h: number;
  volume24h: number;
  buyPressure: number;
  timestamp: number;
}

const COINGECKO =
  'https://api.coingecko.com/api/v3/simple/price?ids=hedera-hashgraph&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true';

export async function fetchPoolSnapshot(): Promise<PoolSnapshot> {
  const res = await fetch(COINGECKO);
  if (!res.ok) throw new Error(`CoinGecko ${res.status}`);
  const data = (await res.json()) as Record<string, Record<string, number>>;
  const hbar = data['hedera-hashgraph'];

  // Buy pressure: derived from 24h momentum (0.1 = heavy sell, 0.9 = heavy buy)
  const buyPressure = Math.max(0.1, Math.min(0.9, 0.5 + (hbar.usd_24h_change / 100) * 2));

  return {
    price: hbar.usd,
    change24h: hbar.usd_24h_change,
    volume24h: hbar.usd_24h_vol,
    buyPressure,
    timestamp: Date.now(),
  };
}
