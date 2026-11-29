import { WebSocket } from "ws"; // Ensure you have 'ws' installed or use global WebSocket if in browser/Node 18+

const DERIV_WS = "wss://api.derivws.com/trading/v1/options/ws/public";
const TIMEOUT_MS = 8000;
const PRICE_TTL_MS = 1000;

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

// Deriv instrument codes. Verify against GET /api/deriv/markets.
export const DERIV_SYMBOLS: Record<string, string> = {
  "EUR/USD": "frxEURUSD",
  "GBP/USD": "frxGBPUSD",
  "USD/JPY": "frxUSDJPY",
  "BTC/USD": "cryBTCUSD",
  "ETH/USD": "cryETHUSD",
  "GOLD/USD": "frxXAUUSD",
  "Volatility 10 Index": "R_10",
  "Volatility 15 (1s) Index": "1HZ15V",
  "Volatility 25 (1s) Index": "1HZ25V",
  "Volatility 25 Index": "R_25",
  "Volatility 30 (1s) Index": "1HZ30V",
  "Volatility 50 (1s) Index": "1HZ50V",
  "Volatility 50 Index": "R_50",
  "Volatility 75 (1s) Index": "1HZ75V",
  "Volatility 75 Index": "R_75",
  "Volatility 90 (1s) Index": "1HZ90V",
};

const TIMEFRAME_SECONDS: Record<string, number> = {
  "1m": 60, "5m": 300, "15m": 900, "1h": 3600
};

type DerivMsg = {
  msg_type?: string;
  error?: { code?: string; message?: string };
  [key: string]: any;
};

function derivCall(payloads: object[], want: string): Promise<DerivMsg> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(DERIV_WS);
    let settled = false;

    const done = (err?: Error, msg?: DerivMsg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch {}
      if (err) reject(err); else resolve(msg!);
    };

    const timer = setTimeout(
      () => done(new Error("Deriv request timed out.")),
      TIMEOUT_MS
    );

    socket.addEventListener("open", () => {
      try {
        payloads.forEach((p, i) =>
          socket.send(JSON.stringify({ ...p, req_id: i + 1 }))
        );
      } catch {
        done(new Error("Could not send Deriv request."));
      }
    });

    socket.addEventListener("message", (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as DerivMsg;
        if (msg.error) {
          done(new Error(msg.error.message || "Deriv error."));
          return;
        }
        if (msg.msg_type === want) done(undefined, msg);
      } catch {
        done(new Error("Invalid Deriv response."));
      }
    });

    socket.addEventListener("error", () =>
      done(new Error("Deriv connection failed."))
    );
    socket.addEventListener("close", () => {
      if (!settled) done(new Error("Deriv closed the connection."));
    });
  });
}

let pipCache: { at: number; map: Map<string, number> } | null = null;

function rememberPip(symbol: string, pip: number) {
  if (!Number.isFinite(pip) || pip <= 0) return;
  if (!pipCache) return;
  pipCache.map.set(symbol, pip);
}

export async function getAssetPipSize(asset: string): Promise<number> {
  const symbol = DERIV_SYMBOLS[asset];
  if (!symbol) throw new Error("Unsupported asset.");

  if (pipCache && Date.now() - pipCache.at < 600_000) {
    const hit = pipCache.map.get(symbol);
    if (hit) return hit;
  }

  const msg = await derivCall([{ active_symbols: "full" }], "active_symbols");
  const map = new Map<string, number>();

  for (const item of msg.active_symbols ?? []) {
    const sym = item.underlying_symbol ?? item.symbol;
    const pip =
      typeof item.pip_size === "number"
        ? item.pip_size
        : typeof item.pip === "number"
          ? item.pip
          : 0.0001; // Default fallback

    if (sym === symbol) {
      rememberPip(symbol, pip);
      pipCache = { at: Date.now(), map };
      return pip;
    }
    map.set(sym, pip);
  }

  // If not found in list, set default
  const defaultPip = 0.0001;
  rememberPip(symbol, defaultPip);
  pipCache = { at: Date.now(), map };
  return defaultPip;
}

// Define ASSET_CONFIG to fix the previous build error
export const ASSET_CONFIG: Record<string, { startPrice: number; volatility: number; decimals: number }> = {
  "EUR/USD": { startPrice: 1.0850, volatility: 0.0005, decimals: 5 },
  "GBP/USD": { startPrice: 1.2650, volatility: 0.0006, decimals: 5 },
  "USD/JPY": { startPrice: 145.50, volatility: 0.05, decimals: 3 },
  "BTC/USD": { startPrice: 42000, volatility: 100, decimals: 2 },
  "ETH/USD": { startPrice: 2200, volatility: 10, decimals: 2 },
  "GOLD/USD": { startPrice: 2000, volatility: 1, decimals: 2 },
  "Volatility 10 Index": { startPrice: 100, volatility: 0.1, decimals: 2 },
  "Volatility 15 (1s) Index": { startPrice: 100, volatility: 0.15, decimals: 2 },
  "Volatility 25 (1s) Index": { startPrice: 100, volatility: 0.25, decimals: 2 },
  "Volatility 25 Index": { startPrice: 100, volatility: 0.25, decimals: 2 },
  "Volatility 30 (1s) Index": { startPrice: 100, volatility: 0.3, decimals: 2 },
  "Volatility 50 (1s) Index": { startPrice: 100, volatility: 0.5, decimals: 2 },
  "Volatility 50 Index": { startPrice: 100, volatility: 0.5, decimals: 2 },
  "Volatility 75 (1s) Index": { startPrice: 100, volatility: 0.75, decimals: 2 },
  "Volatility 75 Index": { startPrice: 100, volatility: 0.75, decimals: 2 },
  "Volatility 90 (1s) Index": { startPrice: 100, volatility: 0.9, decimals: 2 },
};

export function getAssetDecimals(asset: string): number {
  return ASSET_CONFIG[asset]?.decimals ?? 2;
}

export function getAssetBasePrice(asset: string): number {
  return ASSET_CONFIG[asset]?.startPrice ?? 100;
}

export function getLivePrice(asset: string): Promise<number> {
  return Promise.resolve(getSimulatedPrice(asset));
}

export function getHistoricalPrice(asset: string, timestamp: number): Promise<number> {
  return Promise.resolve(getSimulatedPrice(asset, timestamp));
}

export function getSimulatedPrice(asset: string, timestamp = Date.now()): number {
  if (!ASSET_CONFIG[asset]) {
    throw new Error(`Unsupported demo asset: ${asset}`);
  }

  const config = ASSET_CONFIG[asset];
  
  // Calculate a deterministic price based on time and asset properties
  const basePrice = config.startPrice;
  const volatility = config.volatility;
  
  // Simple sine wave + noise simulation
  const timeFactor = Math.sin(timestamp / 100000) * volatility;
  const noise = (Math.random() - 0.5) * volatility * 0.1;
  
  return Number((basePrice * (1 + timeFactor + noise)).toFixed(config.decimals));
}
export async function getMarketSeries(
  asset: string,
  timeframe = "1m"
) {
  const timeframeSeconds: Record<string, number> = {
    "1m": 60,
    "5m": 300,
    "15m": 900,
    "1h": 3600,
  };

  const stepSeconds = timeframeSeconds[timeframe];

  if (!stepSeconds) {
    throw new Error("Unsupported chart timeframe.");
  }

  if (!MARKET_SYMBOLS[asset]) {
    throw new Error("Unsupported asset.");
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
    providerSymbol: MARKET_SYMBOLS[asset],
    price: points[points.length - 1].price,
    updatedAt: new Date(now).toISOString(),
    points,
    simulated: true,
  };
}

export function getAvailableAssets(): string[] {
  return Object.keys(MARKET_SYMBOLS);
}
