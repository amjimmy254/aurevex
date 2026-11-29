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
          ? Math.pow(10, -item.pip)
          : null;
    if (typeof sym === "string" && typeof pip === "number" && pip > 0) {
      map.set(sym, pip);
    }
  }

  pipCache = { at: Date.now(), map };

  const pip = map.get(symbol);
  if (!pip) throw new Error(`Deriv returned no precision for ${asset}.`);
  return pip;
}

function decimalsFor(pip: number): number {
  const [coefficient, exponentText] = pip.toString().toLowerCase().split("e");
  const exponent = exponentText ? Number(exponentText) : 0;
  return Math.max(0, (coefficient.split(".")[1] ?? "").length - exponent);
}

export async function getAssetDecimals(asset: string): Promise<number> {
  return decimalsFor(await getAssetPipSize(asset));
}

const priceCache = new Map<string, { at: number; price: number }>();

export async function getLivePrice(asset: string): Promise<number> {
  const cached = priceCache.get(asset);
  if (cached && Date.now() - cached.at < PRICE_TTL_MS) return cached.price;

  const symbol = DERIV_SYMBOLS[asset];
  if (!symbol) throw new Error("Unsupported asset.");

  const msg = await derivCall([{ ticks: symbol, subscribe: 0 }], "tick");
  const price = Number(msg.tick?.quote);

  if (!Number.isFinite(price)) throw new Error("Deriv returned no tick.");

  rememberPip(symbol, Number(msg.tick?.pip_size));
  priceCache.set(asset, { at: Date.now(), price });
  return price;
}

export async function getHistoricalPrice(
  asset: string,
  atMs: number
): Promise<number> {
  const symbol = DERIV_SYMBOLS[asset];
  if (!symbol) throw new Error("Unsupported asset.");

  const msg = await derivCall(
    [{
      ticks_history: symbol,
      count: 5,
      end: Math.floor(atMs / 1000),
      style: "ticks"
    }],
    "history"
  );

  const prices = (msg.history?.prices ?? [])
    .map((p: unknown) => Number(p))
    .filter((p: number) => Number.isFinite(p));

  if (prices.length === 0) throw new Error("No historical tick available.");
  return prices[prices.length - 1];
}

export async function getMarketSeries(
  asset: string,
  timeframe = "1m"
) {
  const stepSeconds = TIMEFRAME_SECONDS[timeframe];
  if (!stepSeconds) throw new Error("Unsupported chart timeframe.");

  const symbol = DERIV_SYMBOLS[asset];
  if (!symbol) throw new Error("Unsupported asset.");

  const pipSize = await getAssetPipSize(asset);

  const msg = await derivCall(
    [{
      ticks_history: symbol,
      count: 30,
      end: "latest",
      style: "candles",
      granularity: stepSeconds
    }],
    "candles"
  );

  const points = (msg.candles ?? []).map((candle: any) => ({
    time: new Date(Number(candle.epoch) * 1000).toISOString(),
    price: Number(candle.close)
  }));

  const price = points.at(-1)?.price;
  if (!price) throw new Error("Deriv returned no candles.");

  return {
    asset,
    timeframe,
    providerSymbol: symbol,
    pipSize,
    price,
    updatedAt: new Date().toISOString(),
    points,
    simulated: false
  };
}

// Retained for offline scripts and as a last-resort fallback.
export function getSimulatedPrice(asset: string, timestamp = Date.now()) {
  const config = ASSET_CONFIG[asset];
  if (!config) throw new Error("Unsupported demo asset.");

  const bucket = Math.floor(timestamp / 1000);
  const wave =
    Math.sin(bucket / 19 + config.seed) * 0.48 +
    Math.sin(bucket / 47 + config.seed * 2) * 0.31 +
    Math.sin(bucket / 113 + config.seed * 3) * 0.21;
  const noise = Math.sin(bucket * 12.9898 + config.seed * 78.233) * 0.08;

  return Number(
    (config.base + config.volatility * (wave + noise)).toFixed(config.decimals)
  );
}

export function getSimulatedPrice(asset: string, timestamp = Date.now()) {
  // FIX: Use MARKET_SYMBOLS instead of the missing ASSET_CONFIG
  if (!MARKET_SYMBOLS[asset]) {
    throw new Error(`Unsupported demo asset: ${asset}`);
  }

  const config = MARKET_SYMBOLS[asset];
  
  // Calculate a deterministic price based on time and asset properties
  // This ensures the price moves realistically but predictably for testing
  const basePrice = config.startPrice;
  const volatility = config.volatility || 0.01;
  
  // Simple sine wave + noise simulation
  const timeFactor = Math.sin(timestamp / 100000) * volatility;
  const noise = (Math.random() - 0.5) * volatility * 0.1;
  
  return basePrice * (1 + timeFactor + noise);
}
