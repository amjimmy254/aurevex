
import { createHmac } from "node:crypto";
export const MARKET_SYMBOLS: Record<string, string> = {
  "EUR/USD": "EUR/USD",
  "GBP/USD": "GBP/USD",
  "USD/JPY": "USD/JPY",
  "BTC/USD": "BTC/USD",
  "ETH/USD": "ETH/USD",
  "GOLD/USD": "GOLD/USD",

  "Volatility 10 Index": "Volatility 10 Index",
  "Volatility 15 (1s) Index": "Volatility 15 (1s) Index",
  "Volatility 25 (1s) Index": "Volatility 25 (1s) Index",
  "Volatility 25 Index": "Volatility 25 Index",
  "Volatility 30 (1s) Index": "Volatility 30 (1s) Index",
  "Volatility 50 (1s) Index": "Volatility 50 (1s) Index",
  "Volatility 50 Index": "Volatility 50 Index",
  "Volatility 75 (1s) Index": "Volatility 75 (1s) Index",
  "Volatility 75 Index": "Volatility 75 Index",
  "Volatility 90 (1s) Index": "Volatility 90 (1s) Index",
};

const ASSET_CONFIG: Record<
  string,
  { base: number; volatility: number; decimals: number; seed: number }
> = {
  "EUR/USD": { base: 1.085, volatility: 0.0018, decimals: 5, seed: 11 },
  "GBP/USD": { base: 1.270, volatility: 0.0022, decimals: 5, seed: 23 },
  "USD/JPY": { base: 150, volatility: 0.28, decimals: 3, seed: 37 },
  "BTC/USD": { base: 68000, volatility: 420, decimals: 2, seed: 41 },
  "ETH/USD": { base: 3500, volatility: 32, decimals: 2, seed: 53 },
  "GOLD/USD": { base: 2350, volatility: 8, decimals: 2, seed: 67 },

  // All volatility indices share the same baseline. Their activity level rotates over time.
  "Volatility 10 Index": { base: 1000, volatility: 8, decimals: 2, seed: 71 },
  "Volatility 15 (1s) Index": { base: 1000, volatility: 8, decimals: 2, seed: 73 },
  "Volatility 25 (1s) Index": { base: 1000, volatility: 8, decimals: 2, seed: 79 },
  "Volatility 25 Index": { base: 1000, volatility: 8, decimals: 2, seed: 83 },
  "Volatility 30 (1s) Index": { base: 1000, volatility: 8, decimals: 2, seed: 89 },
  "Volatility 50 (1s) Index": { base: 1000, volatility: 8, decimals: 2, seed: 97 },
  "Volatility 50 Index": { base: 1000, volatility: 8, decimals: 2, seed: 101 },
  "Volatility 75 (1s) Index": { base: 1000, volatility: 8, decimals: 2, seed: 103 },
  "Volatility 75 Index": { base: 1000, volatility: 8, decimals: 2, seed: 107 },
  "Volatility 90 (1s) Index": { base: 1000, volatility: 8, decimals: 2, seed: 109 },
};
export function getAssetVolatility(asset: string): number {
  const config = ASSET_CONFIG[asset];

  if (!config) {
    throw new Error("Unsupported demo asset.");
  }

  return config.volatility;
}

export function getAssetDecimals(asset: string): number {
  const config = ASSET_CONFIG[asset];

  if (!config) {
    throw new Error("Unsupported demo asset.");
  }

  return config.decimals;
}

export function getTradeCashOutQuote({
  stake,
  contractType,
  direction,
  asset,
  entryPrice,
  currentPrice,
  winningNow,
  entryDigit,
  currentDigit,
  remainingSeconds = 0,
}: {
  stake: number;
  contractType: string;
  direction: string;
  asset: string;
  entryPrice: number;
  currentPrice: number;
  winningNow: boolean;
  entryDigit?: number | null;
  currentDigit?: number | null;
  remainingSeconds?: number;
}) {
  if (!Number.isFinite(stake) || stake <= 0) {
    throw new Error("Invalid trade stake.");
  }

  if (!Number.isFinite(remainingSeconds) || remainingSeconds < 0) {
    throw new Error("Invalid remaining trade time.");
  }

  const timeFactor = Math.sqrt(1 + remainingSeconds / 5);
  let score = 0;

  switch (contractType) {
    case "DIRECTIONAL": {
      const volatility = getAssetVolatility(asset);
      if (!Number.isFinite(entryPrice) || !Number.isFinite(currentPrice) ||
          !["CALL", "PUT"].includes(direction)) {
        throw new Error("Invalid directional trade quote.");
      }
      const sign = direction === "CALL" ? 1 : -1;
      score = (((currentPrice - entryPrice) * sign) / volatility * 1.25) / timeFactor;
      break;
    }

    case "EVEN_ODD": {
      if (!["EVEN", "ODD"].includes(direction)) {
        throw new Error("Invalid EVEN/ODD prediction.");
      }
      const matches = currentDigit == null
        ? winningNow
        : direction === "EVEN"
          ? currentDigit % 2 === 0
          : currentDigit % 2 !== 0;
      score = (matches ? 0.85 : -0.85) / timeFactor;
      break;
    }

    case "OVER_UNDER": {
      if (!["OVER", "UNDER"].includes(direction) ||
          entryDigit == null || currentDigit == null) {
        throw new Error("Invalid OVER/UNDER quote.");
      }
      const difference = currentDigit - entryDigit;
      score = ((direction === "OVER" ? difference : -difference) * 0.55 - 0.2) / timeFactor;
      break;
    }

    case "MATCHES_DIFFERS": {
      if (!["MATCHES", "DIFFERS"].includes(direction)) {
        throw new Error("Invalid MATCHES/DIFFERS prediction.");
      }
      const matches = currentDigit != null && entryDigit != null
        ? currentDigit === entryDigit
        : winningNow;
      const predictionMatches = direction === "MATCHES" ? matches : !matches;
      score = (predictionMatches ? 0.85 : -0.85) / timeFactor;
      break;
    }

    default:
      throw new Error("Unsupported trade type.");
  }

  const probability = 1 / (1 + Math.exp(-score));
  const maximumCashOut = stake * 1.95;
  const cashOutAmount = Math.max(
    0.01,
    Math.min(maximumCashOut, Math.round(maximumCashOut * probability * 100) / 100)
  );

  return {
    cashOutAmount,
    netResult: Math.round((cashOutAmount - stake) * 100) / 100,
    winningNow,
  };
}
const TIMEFRAME_SECONDS: Record<string, number> = {
  "1m": 60,
  "5m": 300,
  "15m": 900,
  "1h": 3600,
};

function getPriceSecret(): string {
  const secret = process.env.AUREVEX_MARKET_PRICE_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error("Market price secret is not configured.");
  }

  return secret;
}

function getPriceAnchor(
  asset: string,
  anchorIndex: number,
  config: { base: number; volatility: number; seed: number }
): number {
  const message = `${asset}:${config.seed}:${anchorIndex}`;

  const digest = createHmac(
    "sha256",
    getPriceSecret()
  )
    .update(message)
    .digest();

  const randomValue = digest.readUInt32BE(0) / 0xffffffff;
  const movement = (randomValue * 2 - 1) * 0.8;

  // Rotate each volatility index through quieter and more active periods.
  // Every index has the same possible range; its seed offsets the cycle phase.
  const isVolatilityIndex = asset.startsWith("Volatility ");
  const cycleSeconds = 300;
  const phase = (config.seed * 2.399963229728653) % (Math.PI * 2);
  const activity = isVolatilityIndex
    ? 0.35 + 1.3 * (0.5 + 0.5 * Math.sin(
        (anchorIndex / cycleSeconds) * Math.PI * 2 + phase
      ))
    : 1;

  return config.base + config.volatility * activity * movement;
}

export function getSimulatedPrice(
  asset: string,
  timestamp = Date.now()
) {
  const config = ASSET_CONFIG[asset];

  if (!config) {
    throw new Error("Unsupported demo asset.");
  }

  if (!Number.isFinite(timestamp)) {
    throw new Error("Invalid market timestamp.");
  }

  const intervalMs = 1_000;
  const anchorIndex = Math.floor(timestamp / intervalMs);
  const progress = (timestamp % intervalMs) / intervalMs;

  const startPrice = getPriceAnchor(
    asset,
    anchorIndex,
    config
  );

  const endPrice = getPriceAnchor(
    asset,
    anchorIndex + 1,
    config
  );

  const smoothProgress =
    progress * progress * (3 - 2 * progress);

  const price =
    startPrice +
    (endPrice - startPrice) * smoothProgress;

  return Number(price.toFixed(config.decimals));
}

export async function getMarketSeries(
  asset: string,
  timeframe = "1m"
) {
  const stepSeconds = TIMEFRAME_SECONDS[timeframe];

  if (!ASSET_CONFIG[asset]) {
    throw new Error("Unsupported demo asset.");
  }

  if (!stepSeconds) {
    throw new Error("Unsupported chart timeframe.");
  }

  const now = Date.now();

  const points = Array.from({ length: 30 }, (_, index) => {
    const timestamp =
      now - (29 - index) * stepSeconds * 1000;

    return {
      time: new Date(timestamp).toISOString(),
      price: getSimulatedPrice(asset, timestamp),
    };
  });

  return {
    asset,
    timeframe,
    providerSymbol: asset,
    price: getSimulatedPrice(asset, now),
    updatedAt: new Date(now).toISOString(),
    points,
    simulated: true,
  };
}
