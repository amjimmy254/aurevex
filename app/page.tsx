
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getPalplussB2cWithdrawalBreakdown } from "@/lib/palpluss-fees";


const ASSETS = [
  "Volatility 10 Index",
  "Volatility 15 (1s) Index",
  "Volatility 25 (1s) Index",
  "Volatility 25 Index",
  "Volatility 30 (1s) Index",
  "Volatility 50 (1s) Index",
  "Volatility 50 Index",
  "Volatility 75 (1s) Index",
  "Volatility 75 Index",
  "Volatility 90 (1s) Index"
];

const VOLATILITY_STEPS: Record<string, number> = {
  "Volatility 10 Index": 0.00008,
  "Volatility 15 (1s) Index": 0.00018,
  "Volatility 25 (1s) Index": 0.0003,
  "Volatility 25 Index": 0.00016,
  "Volatility 30 (1s) Index": 0.00038,
  "Volatility 50 (1s) Index": 0.00062,
  "Volatility 50 Index": 0.00032,
  "Volatility 75 (1s) Index": 0.00085,
  "Volatility 75 Index": 0.00052,
  "Volatility 90 (1s) Index": 0.0011
};

const TIMEFRAMES = [
  { label: "1M", value: "1m" },
  { label: "5M", value: "5m" },
  { label: "15M", value: "15m" },
  { label: "1H", value: "1h" }
];

const CONTRACTS = [
  { id: "EVEN_ODD", name: "EVEN / ODD" },
  { id: "OVER_UNDER", name: "OVER / UNDER" },
];

export default function Home() {
  const [asset, setAsset] = useState("Volatility 10 Index");
  const [timeframe, setTimeframe] = useState("1m");
  const [contract, setContract] = useState("EVEN_ODD");
  const [prediction, setPrediction] = useState("EVEN");
  const [amount, setAmount] = useState("1");
  const [expiry, setExpiry] = useState("60");
  const [targetPrice, setTargetPrice] = useState("");
  const [selectedDigit, setSelectedDigit] = useState("5");
  const [chartClock, setChartClock] = useState("");
  const [chartZoom, setChartZoom] = useState(1);

useEffect(() => {
  const updateClock = () => {
    setChartClock(new Date().toLocaleTimeString());
  };

  updateClock();
  const interval = setInterval(updateClock, 1000);

  return () => clearInterval(interval);
}, []);
 
 
  const [price, setPrice] = useState<number | null>(null);
  const [previousPrice, setPreviousPrice] = useState<number | null>(null);
const [chartPoints, setChartPoints] = useState<number[]>([]);
  const [marketHistories, setMarketHistories] = useState<
  Record<string, number[]>
>({});
  const marketHistoriesRef = useRef<Record<string, number[]>>({});
const [realChartPoints, setRealChartPoints] = useState<number[]>([]);
const chartPointTimesRef = useRef<number[]>([]);
const realChartPointTimesRef = useRef<number[]>([]);

const [digitChartPoints, setDigitChartPoints] = useState<number[]>([]);
const [realDigitChartPoints, setRealDigitChartPoints] = useState<number[]>([]);
  const [highestDigit, setHighestDigit] = useState<number | null>(null);
const [lowestDigit, setLowestDigit] = useState<number | null>(null);
  const [publishedDigitStats, setPublishedDigitStats] = useState(
  Array.from({ length: 10 }, (_, digit) => ({
    digit,
    count: 0,
    percentage: 0
  }))
);

const marketRoundCountRef = useRef(0);
const digitPointCountRef = useRef(0);
const [realChartPrice, setRealChartPrice] = useState<number | null>(null);
  const [lastUpdated, setLastUpdated] = useState("");
  const [marketError, setMarketError] = useState("");
  const [marketLoading, setMarketLoading] = useState(true);

useEffect(() => {
  let cancelled = false;
  let initialized = false;
  let latestPrice: number | null = null;
  let pendingChartPrune = 0;
  let roundSyncInFlight = false;

  const priceDigits =
    asset === "USD/JPY"
      ? 3
      : ["EUR/USD", "GBP/USD"].includes(asset)
        ? 5
        : 2;

  function applyRecordedDigit(
    value: number,
    digit: number | null
  ): number {
    if (
      digit === null ||
      !Number.isInteger(digit) ||
      digit < 0 ||
      digit > 9
    ) {
      return value;
    }

    const formatted = value.toFixed(priceDigits);
    const adjusted =
      formatted.slice(0, -1) + String(digit);

    return Number(adjusted);
  }

  async function syncPublishedRound() {
    if (roundSyncInFlight || cancelled) return;

    roundSyncInFlight = true;

    try {
      const response = await fetch("/api/rounds/sync", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ asset }),
        cache: "no-store",
      });

      if (!response.ok) {
        const result = await response.json().catch(() => ({}));

        console.error(
          "Published round synchronisation failed:",
          result.error || response.status
        );
      }
    } catch (error) {
      console.error(
        "Published round synchronisation error:",
        error
      );
    } finally {
      roundSyncInFlight = false;
    }
  }

  marketRoundCountRef.current = 0;
  digitPointCountRef.current = 0;

  chartPointTimesRef.current = [];
  realChartPointTimesRef.current = [];

  setChartPoints([]);
  setRealChartPoints([]);
  setDigitChartPoints([]);
  setRealDigitChartPoints([]);
  setMarketLoading(true);

  async function loadSimulatedMarket() {
    try {
      const response = await fetch(
        `/api/market-price?asset=${encodeURIComponent(asset)}&timeframe=${encodeURIComponent(timeframe)}`,
        { cache: "no-store" }
      );

      const data = await response.json();

      if (
        !response.ok ||
        !Array.isArray(data.points) ||
        !Number.isFinite(Number(data.price))
      ) {
        throw new Error(
          data.error || "Simulated market unavailable."
        );
      }

      if (cancelled) return;

      const marketPrice = Number(data.price);

      const recordedDigit =
        data.latestRecordedDigit !== null &&
        data.latestRecordedDigit !== undefined &&
        Number.isInteger(Number(data.latestRecordedDigit)) &&
        Number(data.latestRecordedDigit) >= 0 &&
        Number(data.latestRecordedDigit) <= 9
          ? Number(data.latestRecordedDigit)
          : null;

      const realMarketPrice = applyRecordedDigit(
        marketPrice,
        recordedDigit
      );

      const now = Date.now();

      if (!initialized) {
        const validPoints = data.points.filter(
          (point: any) =>
            Number.isFinite(Number(point.price)) &&
            Number.isFinite(new Date(point.time).getTime())
        );

        const prices = validPoints
          .map((point: any) => Number(point.price))
          .slice(-499);

        const times = validPoints
          .map((point: any) =>
            new Date(point.time).getTime()
          )
          .slice(-499);

        const digits = prices.map((value: number) =>
          Number(
            Math.abs(value).toFixed(priceDigits).slice(-1)
          )
        );

        chartPointTimesRef.current = [...times, now];
        realChartPointTimesRef.current = [...times, now];

        const historyKey = `${asset}:${timeframe}`;
        const savedPrices =
          marketHistoriesRef.current[historyKey] || [];

        const initialPrices =
          savedPrices.length > 0
            ? [...savedPrices.slice(-499), marketPrice]
            : [...prices, marketPrice];

        const initialRealPrices = [
          ...initialPrices.slice(0, -1),
          realMarketPrice,
        ];

        const initialDigits = [
          ...digits,
          Number(
            Math.abs(marketPrice)
              .toFixed(priceDigits)
              .slice(-1)
          ),
        ];

        const initialRealDigits = [
          ...initialDigits.slice(0, -1),
          recordedDigit ??
            Number(
              Math.abs(marketPrice)
                .toFixed(priceDigits)
                .slice(-1)
            ),
        ];

        setChartPoints(initialPrices);
        setRealChartPoints(initialRealPrices);

        marketHistoriesRef.current[historyKey] =
          initialPrices;

        setMarketHistories(previous => ({
          ...previous,
          [historyKey]: initialPrices,
        }));

        setDigitChartPoints(initialDigits);
        setRealDigitChartPoints(initialRealDigits);

        digitPointCountRef.current =
          initialRealDigits.length;

        setPreviousPrice(
          prices[prices.length - 1] ?? marketPrice
        );

        initialized = true;
      } else {
        const nextDigit = Number(
          Math.abs(marketPrice)
            .toFixed(priceDigits)
            .slice(-1)
        );

        const nextRealDigit = recordedDigit ?? nextDigit;

        marketRoundCountRef.current += 1;

        digitPointCountRef.current = Math.min(
          500,
          digitPointCountRef.current + 1
        );

        chartPointTimesRef.current = [
          ...chartPointTimesRef.current,
          now,
        ];

        realChartPointTimesRef.current = [
          ...realChartPointTimesRef.current,
          now,
        ];

        setPreviousPrice(latestPrice);

        const historyKey = `${asset}:${timeframe}`;

        const nextHistory = [
          ...(marketHistoriesRef.current[historyKey] || []),
          marketPrice,
        ].slice(-500);

        marketHistoriesRef.current[historyKey] =
          nextHistory;

        setMarketHistories(previous => ({
          ...previous,
          [historyKey]: nextHistory,
        }));

        setChartPoints(points => [
          ...points,
          marketPrice,
        ]);

        setRealChartPoints(points => [
          ...points,
          realMarketPrice,
        ]);

        setDigitChartPoints(points => [
          ...points,
          nextDigit,
        ]);

        setRealDigitChartPoints(points => [
          ...points,
          nextRealDigit,
        ]);

        pendingChartPrune += 1;
      }

      latestPrice = marketPrice;

      // DEMO remains based on the simulated market price.
      setPrice(marketPrice);

      // REAL display uses the latest recorded round digit.
      setRealChartPrice(realMarketPrice);

      setLastUpdated(
        new Date(data.updatedAt).toLocaleTimeString()
      );

      setMarketError("");
      setMarketLoading(false);
    } catch (error) {
      if (!cancelled) {
        setMarketError(
          error instanceof Error
            ? error.message
            : "Simulated market unavailable."
        );

        setMarketLoading(false);
      }
    }
  }

  void loadSimulatedMarket();
  void syncPublishedRound();

  const interval = setInterval(() => {
    void loadSimulatedMarket();
    void syncPublishedRound();
  }, 1000);

  const pruneInterval = setInterval(() => {
    const removeCount = pendingChartPrune;
    pendingChartPrune = 0;

    if (removeCount <= 0) return;

    chartPointTimesRef.current =
      chartPointTimesRef.current.slice(removeCount);

    realChartPointTimesRef.current =
      realChartPointTimesRef.current.slice(removeCount);

    setChartPoints(points =>
      points.slice(removeCount)
    );

    setRealChartPoints(points =>
      points.slice(removeCount)
    );

    setDigitChartPoints(points =>
      points.slice(removeCount)
    );

    setRealDigitChartPoints(points =>
      points.slice(removeCount)
    );
  }, 1000);

  return () => {
    cancelled = true;
    clearInterval(interval);
    clearInterval(pruneInterval);
  };
}, [asset, timeframe]);
 useEffect(() => {
  setPublishedDigitStats(
    Array.from({ length: 10 }, (_, digit) => ({
      digit,
      count: 0,
      percentage: 0
    }))
  );
  setHighestDigit(null);
  setLowestDigit(null);

  let cancelled = false;

  async function loadPublishedDigitStats() {
    try {
      const response = await fetch(
        `/api/rounds?asset=${encodeURIComponent(asset)}`,
        { cache: "no-store" }
      );

      if (!response.ok) return;

      const data = await response.json();

     const round = data.round;

if (
  cancelled ||
  !round ||
  !Array.isArray(round.digitPercentages)
) return;

      const stats = Array.from({ length: 10 }, (_, digit) => {
        const item = round.digitPercentages.find(
  (entry: any) => Number(entry.digit) === digit
);

        return {
          digit,
          count: Number(item?.count ?? 0),
          percentage: Number(item?.percentage ?? 0)
        };
      });

      setPublishedDigitStats(stats);

      const recorded = stats.filter(item => item.count > 0);

      if (recorded.length > 0) {
        setHighestDigit(
          recorded.reduce((a, b) => b.count > a.count ? b : a).digit
        );

        setLowestDigit(
          recorded.reduce((a, b) => b.count < a.count ? b : a).digit
        );
      }
    } catch (error) {
      console.error("Published digit statistics error:", error);
    }
  }

  void loadPublishedDigitStats();

  const interval = setInterval(loadPublishedDigitStats, 1000);

  return () => {
    cancelled = true;
    clearInterval(interval);
  };
}, [asset]);


  const [trades, setTrades] = useState<any[]>([]);
  const [realTrades, setRealTrades] = useState<any[]>([]);
  const [liveTradeQuote, setLiveTradeQuote] = useState<any>(null);
const [realTradesError, setRealTradesError] = useState("");
  const [activeEvenOddTrade, setActiveEvenOddTrade] = useState<{
  id: string;
  prediction: string;
} | null>(null);
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [realWalletBalance, setRealWalletBalance] = useState<number | null>(null);
  const [realWalletDisplayOffset, setRealWalletDisplayOffset] = useState(0);
  const [usdPerKes, setUsdPerKes] = useState<number | null>(null);
const [realWalletError, setRealWalletError] = useState("");
  const [walletError, setWalletError] = useState("");
const [walletTransactions, setWalletTransactions] = useState<any[]>([]);
const [walletActionAmount, setWalletActionAmount] = useState("100");
const [walletActionLoading, setWalletActionLoading] = useState(false);
const [walletActionMessage, setWalletActionMessage] = useState("");
  const [palplussAmount, setPalplussAmount] = useState("10");
const [palplussPhone, setPalplussPhone] = useState("");
const [palplussLoading, setPalplussLoading] = useState(false);
const [palplussMessage, setPalplussMessage] = useState("");
const [palplussRequestKey, setPalplussRequestKey] = useState("");
  const demoResetThisPageRef = useRef(false);
  const depositStatusPollingRef = useRef(false);
  const pendingDepositReconcileRef = useRef(false);
const [scanResults, setScanResults] = useState<Array<{
  asset: string;
  volatility: number;
  range: number;
  trend: string;
  sampleSize: number;
}>>([]);

const [scanLoading, setScanLoading] = useState(false);
const [scanMessage, setScanMessage] = useState("");
const [bestScannedAsset, setBestScannedAsset] = useState("");
  const scanIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
const scanLastAssetRef = useRef("");

useEffect(() => {
  return () => {
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
    }
  };
}, []);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState("TRADE");
  const [menuOpen, setMenuOpen] = useState(false);
 const [accountMode, setAccountMode] = useState<"DEMO" | "REAL">("DEMO");
useEffect(() => {
  let active = true;
  fetch("/api/account-mode", { cache: "no-store" })
    .then(async (response) => {
      const data = await response.json();
      if (active && response.ok && (data.mode === "REAL" || data.mode === "DEMO")) {
        setAccountMode(data.mode);
      }
    })
    .catch((error) => console.error("Account mode load failed:", error));
  return () => { active = false; };
}, []);

  const [theme, setTheme] = useState<"DARK" | "LIGHT">("DARK");
  const [soundEnabled, setSoundEnabled] = useState(false);
  const [tradeOutcomeNotice, setTradeOutcomeNotice] = useState<{ outcome: "WIN" | "LOSS"; message: string } | null>(null);
  const [outcomeDigitHighlight, setOutcomeDigitHighlight] = useState<{ digit: number; outcome: "WIN" | "LOSS" } | null>(null);
  const previousTradeStatusesRef = useRef<Map<string, string>>(new Map());
  const tradeAudioContextRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    try {
      setSoundEnabled(localStorage.getItem("aurevex-sound-enabled") === "true");
    } catch {}
  }, []);

  function playTradeOutcomeSound(
    outcome: "WIN" | "LOSS",
    forcePreview = false
  ) {
    if ((!soundEnabled && !forcePreview) || typeof window === "undefined") return;
    try {
      const AudioContextClass =
        window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) {
        console.warn("This browser does not support Web Audio.");
        return;
      }
      const context =
        tradeAudioContextRef.current || new AudioContextClass();
      tradeAudioContextRef.current = context;

      const playTone = () => {
        if (context.state !== "running") return;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.connect(gain);
        gain.connect(context.destination);
        const now = context.currentTime;
        if (outcome === "WIN") {
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(660, now);
          oscillator.frequency.setValueAtTime(880, now + 0.16);
          oscillator.frequency.setValueAtTime(1046, now + 0.32);
        } else {
          oscillator.type = "triangle";
          oscillator.frequency.setValueAtTime(440, now);
          oscillator.frequency.setValueAtTime(330, now + 0.18);
          oscillator.frequency.setValueAtTime(220, now + 0.36);
        }
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.22, now + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.62);
        oscillator.start(now);
        oscillator.stop(now + 0.65);
      };

      if (context.state === "running") {
        playTone();
      } else {
        void context.resume().then(playTone).catch((error) => {
          console.warn("Could not resume trade audio:", error);
        });
      }
    } catch (error) {
      console.warn("Trade outcome sound unavailable:", error);
    }
  }

  useEffect(() => {
    const currentTrades = [
      ...trades.map((trade: any) => ({ ...trade, soundKey: `DEMO:${trade.id}`, outcomeValue: Number(trade.simulated_result ?? 0) })),
      ...realTrades.map((trade: any) => ({ ...trade, soundKey: `REAL:${trade.id}`, outcomeValue: Number(trade.profit ?? 0) }))
    ];
    const previous = previousTradeStatusesRef.current;
    const completedOutcomes: Array<"WIN" | "LOSS"> = [];
    const completedDigitOutcomes: Array<{ digit: number; outcome: "WIN" | "LOSS" }> = [];

    for (const trade of currentTrades) {
      const status = String(trade.status || "").toUpperCase();
      const oldStatus = previous.get(trade.soundKey);
      const transitionedToClosed =
        (oldStatus === "PENDING" || oldStatus === "OPEN") &&
        !["PENDING", "OPEN"].includes(status);

      if (transitionedToClosed) {
        const outcome =
          status === "WON" || (status === "CASHED_OUT" && trade.outcomeValue > 0)
            ? "WIN"
            : status === "LOST" || (status === "CASHED_OUT" && trade.outcomeValue < 0)
              ? "LOSS"
              : null;

        if (outcome) {
          completedOutcomes.push(outcome);
          const expiryDigit = Number(trade.expiry_digit);
          if (trade.expiry_digit !== null && trade.expiry_digit !== undefined && Number.isInteger(expiryDigit) && expiryDigit >= 0 && expiryDigit <= 9) {
            completedDigitOutcomes.push({ digit: expiryDigit, outcome });
          }
          playTradeOutcomeSound(outcome);
        }
      }
      previous.set(trade.soundKey, status);
    }

    if (completedOutcomes.length > 0) {
      const wins = currentTrades.filter((trade: any) => {
        const status = String(trade.status || "").toUpperCase();
        return status === "WON" || (status === "CASHED_OUT" && trade.outcomeValue > 0);
      }).length;
      const losses = currentTrades.filter((trade: any) => {
        const status = String(trade.status || "").toUpperCase();
        return status === "LOST" || (status === "CASHED_OUT" && trade.outcomeValue < 0);
      }).length;
      const decided = wins + losses;
      const winRate = decided ? (wins / decided) * 100 : 0;
      const lossRate = decided ? (losses / decided) * 100 : 0;
      const latest = completedOutcomes[completedOutcomes.length - 1];
      const latestDigitOutcome = completedDigitOutcomes[completedDigitOutcomes.length - 1];
      if (latestDigitOutcome) setOutcomeDigitHighlight(latestDigitOutcome);

      setTradeOutcomeNotice({
        outcome: latest,
        message: `Trade ${latest === "WIN" ? "won" : "lost"} · Wins: ${wins} · Losses: ${losses} · Win rate: ${winRate.toFixed(1)}% · Loss rate: ${lossRate.toFixed(1)}%`
      });
    }
  }, [trades, realTrades, soundEnabled]);

  useEffect(() => {
    if (!tradeOutcomeNotice) return;
    const timeout = window.setTimeout(() => setTradeOutcomeNotice(null), 6000);
    return () => window.clearTimeout(timeout);
  }, [tradeOutcomeNotice]);

  useEffect(() => {
    if (!outcomeDigitHighlight) return;
    const timeout = window.setTimeout(() => setOutcomeDigitHighlight(null), 3000);
    return () => window.clearTimeout(timeout);
  }, [outcomeDigitHighlight]);

useEffect(() => {
  async function loadTheme() {
    try {
      const response = await fetch("/api/theme", {
        cache: "no-store"
      });
      const data = await response.json();

      if (response.ok && (data.theme === "DARK" || data.theme === "LIGHT")) {
        setTheme(data.theme);
      }
    } catch (error) {
      console.error("Theme loading error:", error);
    }
  }

  loadTheme();
}, []);

useEffect(() => {
  document.documentElement.dataset.theme = theme.toLowerCase();
  localStorage.setItem("aurevex-theme", theme);
}, [theme]);
  const [tradeMode, setTradeMode] = useState("AUTO");
  const [autoTrading, setAutoTrading] = useState(false);
  const [autoMessage, setAutoMessage] = useState("");
  const [autoContract, setAutoContract] = useState("");
const [autoPrediction, setAutoPrediction] = useState("");
const autoTradingRef = useRef(false);

  const [stopLoss, setStopLoss] = useState("999");
  const [profitTarget, setProfitTarget] = useState("100");
 const [multiplier, setMultiplier] = useState("2");
  const [walletModal, setWalletModal] = useState(false);
  
  const [profileName, setProfileName] = useState("real Trader");
  const [profileEmail, setProfileEmail] = useState("demo@aurevex.app");
  const [profileSaving, setProfileSaving] = useState(false);
const [profileMessage, setProfileMessage] = useState("");
  const [historyFilter, setHistoryFilter] = useState<
  "ALL" | "WON" | "LOST" | "CASHED_OUT"
>("ALL");

useEffect(() => {
  async function loadProfile() {
    try {
      const response = await fetch("/api/profile", {
        cache: "no-store"
      });
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not load profile.");
      }

      setProfileName(data.profile.name || "");
      setProfileEmail(data.profile.email || "");
    } catch (error: any) {
      setProfileMessage(error.message || "Could not load profile.");
    }
  }

  loadProfile();
}, []);

async function saveProfile() {
  setProfileSaving(true);
  setProfileMessage("");

  try {
    const response = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: profileName })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Could not update profile.");
    }

    setProfileName(data.profile.name);
    setProfileMessage("Profile updated successfully.");
  } catch (error: any) {
    setProfileMessage(error.message || "Could not update profile.");
  } finally {
    setProfileSaving(false);
  }
}

async function loadWalletTransactions() {
  try {
    const response = await fetch("/api/wallet/transactions", {
      cache: "no-store"
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Could not load transactions.");
    }

    setWalletTransactions(data.transactions || []);
  } catch (error: any) {
    console.error("Transaction history error:", error);
  }
}

async function submitWalletAction(action: "DEPOSIT" | "WITHDRAWAL") {
  const amount = Number(walletActionAmount);

  if (!Number.isFinite(amount) || amount < 5 || amount > 5000) {
  setWalletActionMessage("Enter an amount between $5 and $5,000.");
    return;
  }

  if (Math.round(amount * 100) !== amount * 100) {
    setWalletActionMessage("Use no more than two decimal places.");
    return;
  }

  if (
    action === "WITHDRAWAL" &&
    (walletBalance === null || amount > walletBalance)
  ) {
    setWalletActionMessage("Insufficient demo balance.");
    return;
  }

  setWalletActionLoading(true);
  setWalletActionMessage("");

  try {
    const response = await fetch("/api/wallet/transactions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ action, amount })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Wallet action failed.");
    }

    setWalletActionMessage(data.message);
  await loadWallet();
  } catch (error: any) {
    setWalletActionMessage(error.message || "Something went wrong.");
  } finally {
    setWalletActionLoading(false);
  }
}
  async function submitPalplussWalletAction(
  action: "DEPOSIT" | "WITHDRAWAL"
) {
  const amountUSD = Number(palplussAmount);

  if (
    !Number.isFinite(amountUSD) ||
    amountUSD < 5
  ) {
    setPalplussMessage(
      "Minimum deposit and withdrawal amount is $5 USD."
    );
    return;
  }

  if (!usdPerKes || usdPerKes <= 0) {
    setPalplussMessage(
      "Live exchange rate unavailable. Please try again."
    );
    return;
  }

  const amountKES = Math.ceil(amountUSD / usdPerKes);

  if (!Number.isSafeInteger(amountKES) || amountKES <= 0) {
    setPalplussMessage("Invalid converted KES amount.");
    return;
  }

  if (!palplussPhone.trim()) {
    setPalplussMessage("Enter your M-Pesa phone number.");
    return;
  }

  if (action === "WITHDRAWAL") {
    let requiredDebitKES = amountKES;
    try {
      requiredDebitKES =
        getPalplussB2cWithdrawalBreakdown(amountKES).grossAmountKES;
    } catch {
      setPalplussMessage("The withdrawal amount cannot cover the PalPluss fee and minimum payout.");
      return;
    }

    if (realWalletBalance === null || requiredDebitKES > realWalletBalance) {
      setPalplussMessage("Insufficient genuine-funds balance.");
      return;
    }
  }

setPalplussLoading(true);
    let requestStage = "preparing the deposit request";
  setPalplussMessage("");

  try {
   // Avoid Safari crypto.randomUUID() failure before fetch.
const requestKey =
  palplussRequestKey ||
  `aurevex_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
 requestStage = "sending the request to the server";
    setPalplussRequestKey(requestKey);
   const response = await fetch(
  action === "DEPOSIT"
    ? "/api/palpluss/deposits"
    : "/api/palpluss/payout",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          amount: amountKES * 100,
          phone: palplussPhone,
          idempotencyKey: requestKey
        })
      }
    );

   requestStage = "reading the server response";
const responseText = await response.text();

let data: any;
try {
  data = JSON.parse(responseText);
} catch {
  throw new Error(
    `Server returned an invalid response: ${responseText.slice(0, 150)}`
  );
}

    if (!response.ok) {
      throw new Error(
        data.error || "PalPluss request failed."
      );
    }

    setPalplussMessage(
      action === "WITHDRAWAL" &&
      Number.isFinite(Number(data.fee)) &&
      Number.isFinite(Number(data.netPayout))
        ? `${data.message || "Withdrawal submitted."} Total deducted: KES ${Number(data.amount).toLocaleString("en-KE")}; fee: KES ${Number(data.fee).toLocaleString("en-KE")}; M-Pesa receives: KES ${Number(data.netPayout).toLocaleString("en-KE")}.`
        : data.message ||
          (action === "DEPOSIT"
            ? "STK payment request submitted. Check your M-Pesa phone."
            : "Withdrawal submitted. Awaiting provider confirmation.")
    );

    if (response.status !== 202) {
      setPalplussRequestKey("");
    }

   await loadRealWallet();

if (action === "DEPOSIT") {
if (typeof data.reference === "string") {
  void monitorRecentPalplussDeposit(data.reference);
}
}
} catch (error: any) {
  const errorMessage =
    error instanceof Error ? error.message : String(error);

  setPalplussMessage(
  `${action === "DEPOSIT" ? "Deposit" : "Withdrawal"} failed while ${requestStage}: ${errorMessage}`
  );
  } finally {
    setPalplussLoading(false);
  }
}
  async function loadWallet() {
    try {
      const response = await fetch("/api/wallet", {
        cache: "no-store"
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Wallet unavailable");
      }

      setWalletBalance(Number(data.virtualBalance));
      setWalletError("");
    } catch (error: any) {
      setWalletError(error.message || "Wallet unavailable");
    }
  }
async function loadRealWallet() {
  try {
    const response = await fetch("/api/real-wallet", {
      cache: "no-store"
    });

    const rawResponse = await response.text();

    let data: any;

    try {
      data = JSON.parse(rawResponse);
    } catch {
      throw new Error(
        `Real wallet returned a non-JSON response (HTTP ${response.status}).`
      );
    }

    if (!response.ok) {
      throw new Error(
        data?.error || `Real wallet request failed (HTTP ${response.status}).`
      );
    }

    const availableBalance = Number(data?.availableBalance);

    if (!Number.isFinite(availableBalance) || availableBalance < 0) {
      throw new Error("Real wallet returned an invalid balance.");
    }

    setRealWalletBalance(availableBalance);
    setRealWalletDisplayOffset(Number(data.displayOffsetUSD) || 0);
    setRealWalletError("");
  } catch (error: any) {
    setRealWalletError(error.message || "Real wallet unavailable");
  }
}
  async function monitorRecentPalplussDeposit(reference: string) {
  if (depositStatusPollingRef.current) return;

  depositStatusPollingRef.current = true;

  try {
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        const response = await fetch(
        `/api/palpluss/deposits/status?reference=${encodeURIComponent(reference)}`,
          { cache: "no-store" }
        );

        const data = await response.json();

        if (response.status === 404) return;

        if (response.status === 409) {
          setPalplussMessage(
            data.error || "Deposit verification needs attention."
          );
          return;
        }

        if (response.ok && data.providerVerified) {
          if (
            data.providerStatus === "SUCCESS" &&
            data.status === "SUCCEEDED"
          ) {
            await loadRealWallet();
            setPalplussMessage(
              "Payment verified with PalPluss. Wallet updated."
            );
            return;
          }

          if (
            ["FAILED", "CANCELLED", "EXPIRED", "REVERSED"].includes(
              data.providerStatus
            )
          ) {
            setPalplussMessage(
              `PalPluss reports this payment as ${data.providerStatus}.`
            );
            return;
          }
        }
      } catch (error) {
        console.error("Deposit status check failed:", error);
      }

      if (attempt < 9) {
        await new Promise((resolve) => setTimeout(resolve, 30000));
      }
    }
  } finally {
    depositStatusPollingRef.current = false;
  }
}
  async function reconcilePendingPalplussDeposits() {
  if (pendingDepositReconcileRef.current) return;

  pendingDepositReconcileRef.current = true;

  try {
    const response = await fetch(
      "/api/palpluss/deposits/reconcile-pending",
      {
        method: "POST",
        cache: "no-store"
      }
    );

    if (!response.ok) return;

    const data = await response.json();

    const credited = Array.isArray(data.results) &&
      data.results.some(
        (item: any) => item.status === "SUCCEEDED"
      );

    if (credited) {
      await loadRealWallet();
      await loadWalletTransactions();
    }
  } catch (error) {
    console.error(
      "Pending PalPluss reconciliation request failed:",
      error
    );
  } finally {
    pendingDepositReconcileRef.current = false;
  }
}
  async function loadExchangeRate() {
    try {
      const response = await fetch("/api/exchange-rate", {
        cache: "no-store"
      });

      const data = await response.json();
      const rate = Number(data?.usdPerKes);

      if (!response.ok || !Number.isFinite(rate) || rate <= 0) {
        throw new Error("Exchange rate unavailable");
      }

      setUsdPerKes(rate);
    } catch {
      setUsdPerKes(null);
    }
  }

  function runVolatilityScan() {
    if (scanLoading) {
      if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
      setScanLoading(false);
      setScanMessage("Volatility scan stopped.");
      return;
    }

    let requestInFlight = false;

    async function refreshBestMarkets() {
      if (requestInFlight) return;
      requestInFlight = true;

      try {
        const results = await Promise.all(
          ASSETS.map(async (market) => {
            const response = await fetch(
              `/api/market-price?asset=${encodeURIComponent(market)}&timeframe=${encodeURIComponent(timeframe)}`,
              { cache: "no-store" }
            );
            const data = await response.json();

            if (!response.ok || !Array.isArray(data.points) || data.points.length < 3) {
              throw new Error(`${market}: price history unavailable`);
            }

            const prices = data.points
              .map((point: any) => Number(point.price))
              .filter((value: number) => Number.isFinite(value) && value > 0);

            if (prices.length < 3) {
              throw new Error(`${market}: insufficient price history`);
            }

            const returns = prices.slice(1).map((value: number, index: number) =>
              ((value - prices[index]) / prices[index]) * 100
            );
            const mean = returns.reduce((sum: number, value: number) => sum + value, 0) / returns.length;
            const variance = returns.reduce((sum: number, value: number) => sum + Math.pow(value - mean, 2), 0) / returns.length;
            const volatility = Math.sqrt(variance);
            const range = ((Math.max(...prices) - Math.min(...prices)) / prices[0]) * 100;
            const netMove = prices[prices.length - 1] - prices[0];
            const trend = netMove > 0 ? "UP" : netMove < 0 ? "DOWN" : "SIDEWAYS";

            return { asset: market, volatility, range, trend, sampleSize: returns.length };
          })
        );

        const ranked = results.sort((a, b) => b.volatility - a.volatility);
        setScanResults(ranked);
        setBestScannedAsset(ranked[0]?.asset ?? "");
        setScanMessage(`Compared ${ranked.length} markets using ${timeframe.toUpperCase()} price history. Refreshes every 5 seconds.`);
      } catch (error: any) {
        setScanMessage(error?.message || "Unable to read market price history.");
      } finally {
        requestInFlight = false;
      }
    }

    setScanLoading(true);
    setScanMessage("Reading price history across all volatility markets...");
    void refreshBestMarkets();
    scanIntervalRef.current = setInterval(() => {
      void refreshBestMarkets();
    }, 5000);
  }

  function loadBestVolatility() {
    if (!bestScannedAsset) {
      setScanMessage("Run the volatility scan first.");
      return;
    }

    setAsset(bestScannedAsset);
    setActiveTab("TRADE");
    setScanMessage(`${bestScannedAsset} selected on the trading chart.`);
  }


  async function loadTrades() {
    try {
      const response = await fetch("/api/trades", {
        cache: "no-store"
      });

      const data = await response.json();

      if (response.ok) {
        const refreshedTrades = data.trades || [];
setTrades(refreshedTrades);

setActiveEvenOddTrade((current) => {
  if (!current) return null;

  const matchingTrade = refreshedTrades.find(
    (trade: any) => String(trade.id) === current.id
  );

  if (!matchingTrade) return current;

return matchingTrade.status === "PENDING" ? current : null;
});
      }
    } catch {
      console.log("Trades unavailable");
    }
  }
  async function loadRealTrades() {
  try {
   const response = await fetch("/api/genuine-trades", {
      cache: "no-store"
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Unable to load REAL trade history");
    }

    setRealTrades(data.trades || []);
    setRealTradesError("");
  } catch (error: any) {
    setRealTradesError(error.message || "REAL trade history unavailable");
  }
}
  async function refreshLiveTradeQuote(mode: string, tradeId: string) {
  try {
    const response = await fetch(
      `/api/trade-quote?mode=${mode}&tradeId=${encodeURIComponent(tradeId)}`,
      { cache: "no-store" }
    );

    const data = await response.json();

    if (response.ok) {
      setLiveTradeQuote(data);
    } else {
      setLiveTradeQuote(null);
    }
  } catch {
    setLiveTradeQuote(null);
  }
}
  useEffect(() => {
    loadExchangeRate();
  }, []);

 useEffect(() => {
    let refreshing = false;

    const refreshTrades = async () => {
      if (refreshing) return;
      refreshing = true;

      try {
        await loadTrades();
      } finally {
        refreshing = false;
      }
    };

    void refreshTrades();

    const interval = setInterval(() => {
      void refreshTrades();
    }, 5000);

    return () => clearInterval(interval);
  }, [asset, timeframe]);

  useEffect(() => {
    let refreshing = false;

    const refreshWalletData = async () => {
      if (refreshing) return;
      refreshing = true;

      try {
        await Promise.all([
          loadWallet(),
          loadRealWallet(),
          loadWalletTransactions()
        ]);
      } finally {
        refreshing = false;
      }
    };

    void refreshWalletData();

    const interval = setInterval(() => {
      void refreshWalletData();
    }, 15000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    void reconcilePendingPalplussDeposits();

    const interval = setInterval(() => {
      void reconcilePendingPalplussDeposits();
    }, 60000);

    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (accountMode !== "REAL") return;

    let refreshing = false;

    const refreshRealTrades = async () => {
      if (refreshing) return;
      refreshing = true;

      try {
        await loadRealTrades();
      } finally {
        refreshing = false;
      }
    };

    void refreshRealTrades();

    const realTradesInterval = setInterval(() => {
      void refreshRealTrades();
    }, 5000);

    return () => clearInterval(realTradesInterval);
  }, [accountMode]);
  useEffect(() => {
    setPrediction(
      contract === "DIRECTIONAL"
        ? "CALL"
        : contract === "EVEN_ODD"
          ? "EVEN"
          : contract === "OVER_UNDER"
            ? "OVER"
            : "MATCHES"
    );
  }, [contract]);

  function stopAutoTrading(reason: string) {
  autoTradingRef.current = false;
  setAutoTrading(false);
  setAutoMessage(reason);
}
 function handleTradeButtonClick(
  selectedContract: string,
  selectedPrediction: string
) {
  // AUTO mode keeps its existing automatic trading cycle.
  if (tradeMode === "AUTO") {
    if (autoTradingRef.current) {
      if (
        autoContract === selectedContract &&
        autoPrediction === selectedPrediction
      ) {
        stopAutoTrading("AUTO trading stopped manually.");
      }
      return;
    }

    setAutoContract(selectedContract);
    setAutoPrediction(selectedPrediction);
    setContract(selectedContract);
    setPrediction(selectedPrediction);

    void runAutoTrading(selectedContract, selectedPrediction);
    return;
  }

  // MANUAL mode: identify the active position.
  const activeTrade =
    accountMode === "DEMO"
      ? trades.find(
          (trade: any) =>
            trade.status === "PENDING"
        )
      : realTrades.find(
    (trade: any) => trade.status === "OPEN"
  );


  // Do not open another position while one is active.
  if (activeTrade) {
    setMessage(
     "You already have an active trade. Wait for it to settle before opening another."
    );
    return;
  }

  setContract(selectedContract);
  setPrediction(selectedPrediction);

  // Place one manual trade.
  void placeTrade(
    selectedContract,
    selectedPrediction,
    Number(amount)
   );
}


function isAutoStopButton(
  selectedContract: string,
  selectedPrediction: string
) {
  return (
    autoTrading &&
    autoContract === selectedContract &&
    autoPrediction === selectedPrediction
  );
}
  function isSelectedOption(
  selectedContract: string,
  selectedPrediction: string
) {
  return (
    contract === selectedContract &&
    prediction === selectedPrediction
  );
}
async function placeTrade(
  selectedContract: string = contract,
  selectedPrediction: string = prediction,
  selectedAmount: number = Number(amount),
  autoSettings?: {
    stopLoss: number;
    profitTarget: number;
    riskMultiplier?: number;
  }
): Promise<string | null> {
  setMessage("");

  const stake = selectedAmount;
  const riskMultiplier = Number(autoSettings?.riskMultiplier ?? multiplier);
  const exposure = Number((stake * riskMultiplier).toFixed(2));

  if (
    !Number.isFinite(stake) ||
    stake < 1 ||
    stake > 100 ||
    !Number.isInteger(riskMultiplier) || riskMultiplier < 2 || riskMultiplier > 10
  ) {
   setMessage("Base stake must be $1–$100 with a whole-number multiplier from 2× to 10×.");
    return null;
  }
  if (accountMode === "REAL" && tradeMode === "AUTO") {
  const target = Number(profitTarget);
  const stop = Number(stopLoss);

  if (
    !Number.isFinite(target) ||
    target <= 0 ||
    !Number.isFinite(stop) ||
    stop <= 0
  ) {
    setMessage("Enter a valid positive profit target and stop loss.");
    return null;
  }
}

  if (accountMode === "DEMO") {
    if (price === null) {
      setMessage("Market price unavailable.");
      return null;
    }

    if (walletBalance === null || exposure > walletBalance) {
      setMessage("Insufficient virtual demo balance.");
      return null;
    }
  }
 

  setLoading(true);

  try {
    const isReal = accountMode === "REAL";

    const response = await fetch(
     isReal ? "/api/genuine-trades" : "/api/trades",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
       body: JSON.stringify(
isReal
 ? {
      action: "OPEN",
      asset,
      contractType: selectedContract,
      prediction: selectedPrediction,
      amount: stake,
       riskMultiplier,
       expirySeconds: Number(expiry),
    
   autoMode: tradeMode === "AUTO",
   stopLossUsd: tradeMode === "AUTO" ? Number(stopLoss) : null,
   profitTargetUsd: tradeMode === "AUTO" ? Number(profitTarget) : null,
      idempotencyKey: crypto.randomUUID(),
     selectedDigit:
  selectedContract === "OVER_UNDER"
    ? selectedPrediction === "OVER" ? 5 : 4
    : null
    }
           : {
    asset,
    contractType: selectedContract,
    prediction: selectedPrediction,
    amount: stake,
       riskMultiplier,
    expirySeconds: Number(expiry),
    autoMode: Boolean(autoSettings),
    stopLoss: autoSettings?.stopLoss,
    profitTarget: autoSettings?.profitTarget,
    targetPrice: null,
              selectedDigit:
  selectedContract === "OVER_UNDER"
    ? selectedPrediction === "OVER" ? 5 : 4
    : selectedContract === "MATCHES_DIFFERS"
      ? Number(selectedDigit)
      : null
              }
        )
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Trade failed.");
    }

    const tradeId = data.trade?.id;

    if (!tradeId) {
      throw new Error("Trade ID was not returned.");
    }

    if (isReal) {
      setRealTrades((current) => [
        data.trade,
        ...current.filter(
          (trade: any) =>
            String(trade.id) !== String(tradeId)
        )
      ]);

      await loadRealTrades();

      
    } else {
      if (selectedContract === "EVEN_ODD") {
        setActiveEvenOddTrade({
          id: String(tradeId),
          prediction: selectedPrediction
        });
      }

      setTrades((current) => [
        data.trade,
        ...current.filter(
          (trade) =>
            String(trade.id) !== String(tradeId)
        )
      ]);

      await loadWallet();

     
    }

    return String(tradeId);
  } catch (error: any) {
    setMessage(error.message || "Trade failed.");
    return null;
  } finally {
    setLoading(false);
  }
}

async function cashOutTrade(tradeId: string) {
  stopAutoTrading("AUTO trading stopped for cash out.");

  try {
    const isReal = accountMode === "REAL";

    const response = await fetch(
      isReal ? "/api/genuine-trades" : "/api/trades",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          action: "CASH_OUT",
          tradeId
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Cash out failed.");
    }

    if (isReal) {
      await loadRealTrades();
      setMessage("Genuine trade cashed out successfully.");
    } else {
      await loadTrades();
      await loadWallet();
      await loadWalletTransactions();
      setMessage("");
    }
  } catch (error: any) {
    setMessage(error.message || "Cash out failed.");
  }
}
async function runAutoTrading(
  selectedContract: string = contract,
  selectedPrediction: string = prediction
) {
  if (accountMode === "REAL") {
    const activeSession = realTrades.find(
      (trade: any) => trade.status === "OPEN"
    );

    if (activeSession) {
      setAutoMessage("You already have an active REAL session.");
      return;
    }

    const baseStake = Number(amount);
    const validatedStopLoss = Number(stopLoss);
    const validatedProfitTarget = Number(profitTarget);

    if (
      !Number.isFinite(baseStake) ||
      baseStake < 1 ||
      baseStake > 100 ||
      !Number.isFinite(validatedStopLoss) ||
      validatedStopLoss <= 0 ||
      !Number.isFinite(validatedProfitTarget) ||
      validatedProfitTarget <= 0
    ) {
      setAutoMessage("Check your stake, Stop Loss and Target Profit.");
      return;
    }

    autoTradingRef.current = true;
    setAutoTrading(true);
    setAutoContract(selectedContract);
    setAutoPrediction(selectedPrediction);
    setAutoMessage("REAL AUTO binary trading started.");

    let sessionNetProfitUSD = 0;
    try {
      while (autoTradingRef.current) {
        const tradeId = await placeTrade(
          selectedContract,
          selectedPrediction,
          baseStake,
          {
            stopLoss: validatedStopLoss,
            profitTarget: validatedProfitTarget,
            riskMultiplier: Number(multiplier)
          }
        );

        if (!tradeId) {
          stopAutoTrading("REAL AUTO stopped: the next contract could not be opened.");
          break;
        }

        let settledTrade: any = null;
        while (autoTradingRef.current) {
          const response = await fetch("/api/genuine-trades", { cache: "no-store" });
          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.error || "Could not monitor the REAL contract.");
          }

          const latestTrades = Array.isArray(data.trades) ? data.trades : [];
          setRealTrades(latestTrades);
          settledTrade = latestTrades.find(
            (trade: any) => String(trade.id) === String(tradeId)
          ) ?? null;

          if (!settledTrade) {
            throw new Error("The active REAL contract could not be found.");
          }
          if (settledTrade.status !== "OPEN") break;
          await new Promise(resolve => setTimeout(resolve, 1000));
        }

        if (!autoTradingRef.current) break;
        if (!settledTrade || settledTrade.status === "OPEN") {
          stopAutoTrading("REAL AUTO stopped: settlement could not be verified.");
          break;
        }

        if (settledTrade.close_reason === "MANUAL_CASH_OUT") {
          stopAutoTrading("REAL AUTO stopped: you cashed out manually.");
          break;
        }
        if (settledTrade.close_reason === "STOP_LOSS") {
          stopAutoTrading("REAL AUTO stopped: Stop Loss reached.");
          break;
        }
        if (settledTrade.close_reason === "PROFIT_TARGET") {
          stopAutoTrading("REAL AUTO stopped: Target Profit reached.");
          break;
        }

        const tradeProfitUSD =
          Number(settledTrade.profit || 0) * Number(settledTrade.usd_per_kes || 0);
        if (!Number.isFinite(tradeProfitUSD)) {
          throw new Error("Could not verify the settled REAL trade result.");
        }
        sessionNetProfitUSD = Number((sessionNetProfitUSD + tradeProfitUSD).toFixed(2));

        if (sessionNetProfitUSD <= -validatedStopLoss) {
          stopAutoTrading("REAL AUTO stopped: session Stop Loss reached.");
          break;
        }
        if (sessionNetProfitUSD >= validatedProfitTarget) {
          stopAutoTrading("REAL AUTO stopped: session Target Profit reached.");
          break;
        }
      }
    } catch (error: any) {
      autoTradingRef.current = false;
      setAutoMessage(error.message || "REAL AUTO monitoring stopped.");
    } finally {
      setAutoTrading(false);
      await loadRealTrades();
    }

    return;
  }
 
  if (autoTradingRef.current) return;

  const startingBalance = walletBalance;

  if (startingBalance === null) {
    setAutoMessage("Please wait for your demo wallet to load.");
    return;
  }
  const baseStake = Number(amount);
const multiplierValue = Number(multiplier);
const validatedStopLoss = Number(stopLoss);
const validatedProfitTarget = Number(profitTarget);
let currentStake = baseStake;
let sessionNetProfit = 0;

if (
  !Number.isFinite(baseStake) ||
  baseStake < 1 ||
  baseStake > 100 ||
 !Number.isFinite(multiplierValue) ||
multiplierValue < 2 ||
multiplierValue > 10 ||
  !Number.isFinite(validatedStopLoss) ||
  validatedStopLoss <= 0 ||
  !Number.isFinite(validatedProfitTarget) ||
  validatedProfitTarget <= 0
) {
  setAutoMessage("Invalid settings. Check investment, multiplier, stop loss and profit target.");
  return;
}

 
  autoTradingRef.current = true;
  setAutoTrading(true);
  setAutoMessage("AUTO trading started.");

  try {
  while (autoTradingRef.current) {
  const placedTradeId = await placeTrade(
  selectedContract,
  selectedPrediction,
  currentStake,
   {
     stopLoss: validatedStopLoss,
     profitTarget: validatedProfitTarget,
     riskMultiplier: multiplierValue
   }
 );
    if (!placedTradeId) {
      stopAutoTrading("AUTO stopped because the trade could not be placed.");
      break;
    }

 let latestTrade: any = null;

while (true) {
  const tradesResponse = await fetch("/api/trades", {
    cache: "no-store"
  });

  if (!tradesResponse.ok) {
    stopAutoTrading("AUTO stopped: could not verify trade settlement.");
    break;
  }

  const tradesData = await tradesResponse.json();

  latestTrade = tradesData.trades?.find(
    (trade: any) => String(trade.id) === placedTradeId
  ) ?? null;

  if (!latestTrade) {
    stopAutoTrading("AUTO stopped: trade could not be found.");
    break;
  }

  if (latestTrade.status !== "PENDING") {
    break;
  }

  await new Promise((resolve) => setTimeout(resolve, 1000));
}

if (!latestTrade || latestTrade.status === "PENDING") {
  break;
}

 

if (!autoTradingRef.current) break;

if (!latestTrade || latestTrade.status === "PENDING") {
  stopAutoTrading("AUTO stopped: previous trade could not be settled.");
  break;
}

sessionNetProfit = Number((
  sessionNetProfit + Number(latestTrade.simulated_result ?? 0)
).toFixed(2));

if (sessionNetProfit <= -validatedStopLoss) {
  stopAutoTrading("AUTO stopped: session Stop Loss reached.");
  break;
}

if (sessionNetProfit >= validatedProfitTarget) {
  stopAutoTrading("AUTO stopped: session Target Profit reached.");
  break;
}

await loadWallet();
    const walletResponse = await fetch("/api/wallet", {
      cache: "no-store"
    });

    if (!walletResponse.ok) {
      stopAutoTrading("AUTO stopped: could not check your demo balance.");
      break;
    }

    const walletData = await walletResponse.json();
const currentBalance = Number(walletData.virtualBalance);

if (!Number.isFinite(currentBalance) || currentBalance < 0) {
  stopAutoTrading("AUTO stopped: invalid demo wallet balance.");
  break;
}


    currentStake = baseStake;
if (currentStake * multiplierValue > currentBalance) {
  stopAutoTrading("Insufficient demo balance for the selected multiplier.");
  break;
}

if (currentBalance <= 0) {
  stopAutoTrading("AUTO stopped: demo balance is zero.");
  break;
}

if (currentStake > currentBalance) {
  stopAutoTrading("Insufficient demo balance for the next multiplied trade.");
  break;
}

   if (currentBalance < Number(amount)) {
      stopAutoTrading("Insufficient demo balance. AUTO stopped.");
      break;
    }
  }
} catch (error) {
  stopAutoTrading(
    error instanceof Error
      ? `AUTO stopped: ${error.message}`
      : "AUTO stopped because of an unexpected error."
  );
}
}

  async function logout() {
    await fetch("/api/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const pending = trades.filter(
    (trade) => trade.status === "PENDING"
  );
  const activeCashOutTrade =
    accountMode === "DEMO"
      ? pending[0] ?? null
      : realTrades.find(
          (trade: any) => trade.status === "OPEN"
        ) ?? null;
  useEffect(() => {
  if (!activeCashOutTrade) {
    setLiveTradeQuote(null);
    return;
  }

  setLiveTradeQuote(null);

  const mode = accountMode;
  const tradeId = String(activeCashOutTrade.id);

  void refreshLiveTradeQuote(mode, tradeId);

 const quoteInterval = setInterval(() => {
  void refreshLiveTradeQuote(mode, tradeId);
}, 1000);

  return () => clearInterval(quoteInterval);
}, [accountMode, activeCashOutTrade?.id]);
const isPendingOption = (
  contractType: string,
  prediction: string
) => {
if (accountMode === "REAL") {
    return realTrades.some(
      (trade: any) =>
        trade.status === "OPEN" &&
        trade.contract_type === contractType &&
        trade.direction === prediction
    );
  }

  return (
    (
      contractType === "EVEN_ODD" &&
      activeEvenOddTrade?.prediction === prediction
    ) ||
    pending.some(
      (trade) =>
        trade.contract_type === contractType &&
        trade.contract_prediction === prediction
    )
  );
};

  const settled = trades.filter(
    (trade) => trade.status !== "PENDING"
  );
  const filteredSettled = settled.filter(
  (trade) =>
    historyFilter === "ALL" || trade.status === historyFilter
);

const filteredRealTrades = realTrades
  .filter((trade) => trade.status !== "OPEN")
  .filter(
    (trade) =>
      historyFilter === "ALL" || trade.status === historyFilter
  );

const analysisTrades = (accountMode === "REAL" ? realTrades : trades)
  .filter((trade: any) => accountMode === "REAL"
    ? trade.status !== "OPEN"
    : trade.status !== "PENDING")
  .map((trade: any) => {
    const rawProfit = accountMode === "REAL"
      ? Number(trade.profit ?? 0)
      : Number(trade.simulated_result ?? 0);
    const profitUSD = accountMode === "REAL"
      ? (usdPerKes !== null ? rawProfit * usdPerKes : 0)
      : rawProfit;
    const stakeBase = Number(trade.amount ?? 0);
    const stake = accountMode === "REAL"
      ? stakeBase * Number(trade.risk_multiplier ?? 1)
      : stakeBase * Number(trade.risk_multiplier ?? 1);
    const stakeUSD = accountMode === "REAL"
      ? (usdPerKes !== null ? stake * usdPerKes : 0)
      : stake;
    return { ...trade, analysisProfitUSD: profitUSD, analysisStakeUSD: stakeUSD };
  });
const analysisWins = analysisTrades.filter((trade: any) => trade.analysisProfitUSD > 0).length;
const analysisLosses = analysisTrades.filter((trade: any) => trade.analysisProfitUSD < 0).length;
const analysisFlat = analysisTrades.length - analysisWins - analysisLosses;
const analysisNet = analysisTrades.reduce((sum: number, trade: any) => sum + trade.analysisProfitUSD, 0);
const analysisStaked = analysisTrades.reduce((sum: number, trade: any) => sum + trade.analysisStakeUSD, 0);
const analysisDecided = analysisWins + analysisLosses;
const analysisWinRate = analysisDecided > 0
  ? (analysisWins / analysisDecided) * 100
  : 0;
const analysisLossRate = analysisDecided > 0
  ? (analysisLosses / analysisDecided) * 100
  : 0;
const analysisBest = analysisTrades.reduce((best: any, trade: any) =>
  !best || trade.analysisProfitUSD > best.analysisProfitUSD ? trade : best, null);
const analysisWorst = analysisTrades.reduce((worst: any, trade: any) =>
  !worst || trade.analysisProfitUSD < worst.analysisProfitUSD ? trade : worst, null);
const analysisByType = ["EVEN_ODD", "OVER_UNDER"].map((type) => {
  const items = analysisTrades.filter((trade: any) => trade.contract_type === type);
  const net = items.reduce((sum: number, trade: any) => sum + trade.analysisProfitUSD, 0);
  return { type, count: items.length, net };
});
  const outcomeSource = accountMode === "REAL" ? realTrades : trades;

const recentTradeResults = outcomeSource
  .filter((trade: any) => {
    if (accountMode === "REAL") {
      return (
        trade.status !== "OPEN" &&
        (
          trade.status === "WON" ||
          trade.status === "LOST" ||
          Number(trade.profit ?? 0) !== 0
        )
      );
    }

    return (
      trade.status === "WON" ||
      trade.status === "LOST" ||
      (
        trade.status === "CASHED_OUT" &&
        Number(trade.simulated_result ?? 0) !== 0
      )
    );
  })
  .slice(0, 20)
  .map((trade: any) => ({
    ...trade,
    outcome:
      trade.status === "WON"
        ? "WON"
        : trade.status === "LOST"
          ? "LOST"
          : Number(
              accountMode === "REAL"
                ? trade.profit
                : trade.simulated_result
            ) > 0
            ? "WON"
            : "LOST"
  }));

const recentWins = recentTradeResults.filter(
  (trade: any) => trade.outcome === "WON"
).length;

const recentLosses = recentTradeResults.filter(
  (trade: any) => trade.outcome === "LOST"
).length;

const latestTradeResult = recentTradeResults[0] ?? null;

const latestResultAmount = latestTradeResult
  ? accountMode === "REAL"
    ? Number(
        latestTradeResult.payout ??
        (
          Number(latestTradeResult.amount) *
          Number(latestTradeResult.risk_multiplier ?? 1) +
          Number(latestTradeResult.profit ?? 0)
        )
      )
    : latestTradeResult.status === "WON"
      ? Number(latestTradeResult.amount) *
        Number(latestTradeResult.risk_multiplier ?? 1) * 1.95
      : latestTradeResult.status === "CASHED_OUT"
        ? Number(latestTradeResult.amount) *
          Number(latestTradeResult.risk_multiplier ?? 1) +
          Number(latestTradeResult.simulated_result ?? 0)
        : 0
  : 0;

const latestTradeOutcome = latestTradeResult?.outcome ?? null;

const digitHistory = outcomeSource
  .filter(
    (trade: any) =>
      trade.expiry_digit !== null &&
      trade.expiry_digit !== undefined &&
      Number.isInteger(Number(trade.expiry_digit)) &&
      Number(trade.expiry_digit) >= 0 &&
      Number(trade.expiry_digit) <= 9
  )
  .slice(0, 100);

const oddCount = digitHistory.filter(
  (trade) => Number(trade.expiry_digit) % 2 === 1
).length;

const evenCount = digitHistory.length - oddCount;

const oddRatio = digitHistory.length
  ? oddCount / digitHistory.length
  : 0;

const evenRatio = digitHistory.length
  ? evenCount / digitHistory.length
  : 0;

const displayedDigitPoints =
  accountMode === "REAL"
    ? realDigitChartPoints
    : digitChartPoints;
const actualTotal = publishedDigitStats.reduce(
  (total, item) => total + item.percentage,
  0
);

const actualDigitStats = publishedDigitStats.map(item => ({
  ...item,
  actualPercentage: actualTotal > 0
    ? (item.percentage / actualTotal) * 100
    : 10
}));

const maxDeviation = Math.max(
  ...actualDigitStats.map(item =>
    Math.abs(item.actualPercentage - 10)
  )
);

const balanceScale = maxDeviation > 0
  ? Math.min(1, 3 / maxDeviation)
  : 0;

const digitStats = actualDigitStats.map(item => ({
  ...item,
  balancedPercentage: Number((
    10 + (item.actualPercentage - 10) * balanceScale
  ).toFixed(1))
}));

const priceDigits =
  asset === "USD/JPY"
    ? 3
    : ["EUR/USD", "GBP/USD"].includes(asset)
      ? 5
      : 2;

  const getLastPriceDigit = (value: number | null) => {
    if (value === null || !Number.isFinite(value)) return null;

    const formatted = value.toFixed(priceDigits);
    return Number(formatted.slice(-1));
  };

  const currentPriceDigit = getLastPriceDigit(
  accountMode === "REAL" ? realChartPrice : price
);
  const previousPriceDigit = getLastPriceDigit(previousPrice);

 const displayedChartPoints =
  accountMode === "REAL" ? realChartPoints : chartPoints;
const displayedPrice =
  accountMode === "REAL" ? realChartPrice : price;

const displayedPreviousPrice =
  accountMode === "REAL"
    ? realChartPoints[realChartPoints.length - 2] ?? null
    : previousPrice;
const validChartPrices = displayedChartPoints.filter(
  (value) => Number.isFinite(value)
);

const rawMin = validChartPrices.length
  ? Math.min(...validChartPrices)
  : displayedPrice ?? 0;

const rawMax = validChartPrices.length
  ? Math.max(...validChartPrices)
  : displayedPrice ?? 1;

const rawRange = rawMax - rawMin;

const chartPadding = rawRange > 0
  ? rawRange * 0.15
  : Math.max(Math.abs(rawMax) * 0.0001, 0.01);

const chartMin = rawMin - chartPadding;
const chartMax = rawMax + chartPadding;
const chartRange = chartMax - chartMin;

const currentPriceY = displayedPrice !== null
  ? 205 - ((displayedPrice - chartMin) / chartRange) * 180
  : 115;

const displayedPriceDigit = currentPriceDigit;

const priceLabelValues = Array.from(
  { length: 7 },
  (_, tick) => chartMin + (chartRange / 6) * tick
);

const selectedPriceLabelText =
  displayedPrice?.toFixed(priceDigits) ?? "--";

const animatedPriceLabelText = selectedPriceLabelText;

const rightSideIndicatorDigit = currentPriceDigit ?? 0;

const liveEvenOddTradePrediction =
  (accountMode === "REAL" ? realTrades : trades).find((trade: any) =>
    trade.contract_type === "EVEN_ODD" &&
    (trade.status === "OPEN" || trade.status === "PENDING")
  )?.prediction ??
  (accountMode === "DEMO" ? activeEvenOddTrade?.prediction : null);

const liveDigitParityMatches =
  liveEvenOddTradePrediction === "EVEN"
    ? rightSideIndicatorDigit % 2 === 0
    : liveEvenOddTradePrediction === "ODD"
      ? rightSideIndicatorDigit % 2 === 1
      : null;

const liveDigitGlowColor =
  liveDigitParityMatches === null ? null : liveDigitParityMatches ? "#00ff66" : "#ff1744";

const liveSoundTrade = (accountMode === "REAL" ? realTrades : trades).find((trade: any) =>
  trade.contract_type === "EVEN_ODD" &&
  (trade.status === "OPEN" || trade.status === "PENDING") &&
  (trade.prediction === "EVEN" || trade.prediction === "ODD")
) ?? (accountMode === "DEMO" && activeEvenOddTrade
  ? activeEvenOddTrade
  : null);

const previousLiveSoundMovementRef = useRef<{ tradeKey: string; price: number } | null>(null);

useEffect(() => {
  const tradeKey = liveSoundTrade
    ? `${accountMode}:${liveSoundTrade.id ?? liveEvenOddTradePrediction}`
    : null;

  if (
    !tradeKey ||
    displayedPrice === null ||
    !Number.isFinite(displayedPrice) ||
    liveDigitParityMatches === null
  ) {
    previousLiveSoundMovementRef.current = null;
    return;
  }

  const previousMovement = previousLiveSoundMovementRef.current;
  previousLiveSoundMovementRef.current = {
    tradeKey,
    price: displayedPrice
  };

  // Establish a baseline when a trade opens; play only for subsequent price movements.
  if (!previousMovement || previousMovement.tradeKey !== tradeKey) return;
  if (previousMovement.price === displayedPrice) return;

  playTradeOutcomeSound(liveDigitParityMatches ? "WIN" : "LOSS");
}, [
  accountMode,
  displayedPrice,
  liveDigitParityMatches,
  liveSoundTrade?.id,
  liveEvenOddTradePrediction,
  soundEnabled
]);

const targetY = currentPriceY;
const dynamicChartRange = chartRange;

const priceUp =
  displayedPreviousPrice !== null &&
  displayedPrice !== null &&
  displayedPrice >= displayedPreviousPrice;

const chartColor =
  displayedChartPoints.length > 1 &&
  displayedChartPoints[displayedChartPoints.length - 1] >= displayedChartPoints[0]
    ? accountMode === "REAL" ? "#f0b84b" : "#20d6a0"
    : "#f05b86";

const chartCoordinates = useMemo(() => {
  const points = displayedChartPoints.map((point, index) => ({
    x: (index / Math.max(displayedChartPoints.length - 1, 1)) * 650,
   y: 205 - ((point - chartMin) / chartRange) * 180,
  }));

  if (points.length < 2) return "";

let path = `M ${points[0].x},${points[0].y}`;

  // Smooth curve through existing chart points
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];

    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;

    path += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`;
  }

  return path;
}, [
  displayedChartPoints,
  chartMin,
  chartRange,
]);
 function goTo(tab: string) {
  if (tab === "WALLET" && accountMode !== "REAL") {
    return;
  }

  setActiveTab(tab);
  setMenuOpen(false);
}

  return (
    <main className="aurevex">
      <header className="topbar">
        <button
          className="menu-button"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          ☰
        </button>

        <div className="brand-controls">
          <button
            className="brand brand-button"
            onClick={() => goTo("TRADE")}
          >
            <span className="brand-icon">A</span>
            <span>AUREVEX</span>
          </button>
          <div className="header-preferences" aria-label="Display and sound settings">
            <button
              type="button"
              className={`header-preference-toggle ${theme === "LIGHT" ? "active" : ""}`}
              aria-label={theme === "DARK" ? "Switch to light theme" : "Switch to dark theme"}
              title={theme === "DARK" ? "Switch to light theme" : "Switch to dark theme"}
              onClick={async () => {
                const nextTheme = theme === "DARK" ? "LIGHT" : "DARK";
                setTheme(nextTheme);
                try {
                  const response = await fetch("/api/theme", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ theme: nextTheme })
                  });
                  if (!response.ok) throw new Error("Theme preference could not be saved.");
                } catch (error) {
                  console.error("Theme save error:", error);
                }
              }}
            >
              <span>{theme === "DARK" ? "☀" : "☾"}</span>
              <small>{theme === "DARK" ? "LIGHT" : "DARK"}</small>
            </button>
            <button
              type="button"
              className={`header-preference-toggle sound-toggle ${soundEnabled ? "active" : ""}`}
              aria-label={soundEnabled ? "Turn trade sounds off" : "Turn trade sounds on"}
              title={soundEnabled ? "Trade sounds on" : "Trade sounds off"}
              onClick={() => {
                const nextEnabled = !soundEnabled;
                setSoundEnabled(nextEnabled);
                try {
                  localStorage.setItem("aurevex-sound-enabled", String(nextEnabled));
                } catch {}
                if (nextEnabled) {
                  // iOS Safari requires audio to be unlocked by a direct user tap.
                  playTradeOutcomeSound("WIN", true);
                }
              }}
            >
              <span>{soundEnabled ? "♫" : "♪"}</span>
              <small>SOUND {soundEnabled ? "ON" : "OFF"}</small>
            </button>
          </div>
        </div>

        <div className="header-actions">
          <button
            className="balance balance-button"
            onClick={() => goTo("WALLET")}
          >
            <small>
  {accountMode === "DEMO" ? "DEMO BALANCE" : "REAL WALLET"}
</small>

<strong>
  {accountMode === "DEMO"
    ? walletBalance === null
      ? "Loading..."
      : `$${walletBalance.toFixed(2)}`
    : realWalletBalance === null
      ? realWalletError
        ? "NOT CONNECTED"
        : "Loading..."
      : usdPerKes === null
        ? "USD RATE UNAVAILABLE"
     : `$${((realWalletBalance * usdPerKes) + realWalletDisplayOffset).toFixed(2)}`
  }
</strong>
          </button>

          <div style={{ display: "flex", gap: "6px" }}>
            <div style={{ display: "flex", gap: "6px" }}>
  <button
    onClick={async () => {
      try {
        const response = await fetch("/api/account-mode", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "REAL" }),
          cache: "no-store"
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not switch to REAL mode.");
        setAccountMode("REAL");
      } catch (error: any) {
        setWalletError(error.message || "Could not switch to REAL mode.");
      }
    }}
    style={{
      padding: "8px 12px",
      borderRadius: "8px",
      border: "1px solid #f59e0b",
      background: accountMode === "REAL" ? "#f59e0b" : "transparent",
      color: accountMode === "REAL" ? "#000" : "#fff",
      cursor: "pointer",
    }}
  >
    REAL
  </button>

  <button
   onClick={async () => {
  if (!demoResetThisPageRef.current) {
    try {
      const response = await fetch("/api/demo/reset", {
        method: "POST",
        cache: "no-store"
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Could not reset Demo.");
      }

      demoResetThisPageRef.current = true;
      setWalletBalance(2000);
      setTrades([]);
      setWalletTransactions([]);
      setActiveEvenOddTrade(null);
      setWalletError("");
    } catch (error: any) {
      setWalletError(error.message || "Demo reset failed.");
      return;
    }
  }

  try {
    const modeResponse = await fetch("/api/account-mode", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "DEMO" }),
      cache: "no-store"
    });
    const modeData = await modeResponse.json();
    if (!modeResponse.ok) throw new Error(modeData.error || "Could not switch to DEMO mode.");
  } catch (error: any) {
    setWalletError(error.message || "Could not switch to DEMO mode.");
    return;
  }

  setAccountMode("DEMO");
  setActiveTab("TRADE");
}}
    style={{
      padding: "8px 12px",
      borderRadius: "8px",
      border: "1px solid #22c55e",
      background: accountMode === "DEMO" ? "#22c55e" : "transparent",
      color: accountMode === "DEMO" ? "#000" : "#fff",
      cursor: "pointer",
    }}
  >
    DEMO
  </button>
</div>
          </div>
      </div>
      </header>
       {menuOpen && (
        <>
          <button
            className="menu-overlay"
            onClick={() => setMenuOpen(false)}
          />

          <aside className="menu-panel">
            <div className="menu-brand">
              <span className="brand-icon">A</span>
              <div>
                <strong>AUREVEX</strong>
                <small>TRADING PLATFORM</small>
              </div>
            </div>

            <div className="menu-section">MAIN MENU</div>

            <button onClick={() => goTo("TRADE")}>
              <span>⌁</span> Trading Dashboard
            </button>

            <button onClick={() => goTo("POSITIONS")}>
              <span>◷</span> Positions & History
            </button>

            <button onClick={() => goTo("AI")}>
              <span>✦</span> AUREVEX AI
            </button>

            {accountMode === "REAL" && (
              <button onClick={() => {
  setMenuOpen(false);
  window.location.href = "/predictor?mode=REAL";
}}>
                <span>✧</span> AI Predictor · $10/week · $30/month
              </button>
            )}

            <button onClick={() => goTo("WALLET")}>
              <span>◉</span> Demo Wallet
            </button>

            <div className="menu-section">ACCOUNT</div>


            <button onClick={() => {
  setMenuOpen(false);
  window.location.href = "/profile";
}}>
              <span>♙</span> My Profile
            </button>

            <button onClick={() => goTo("SETTINGS")}>
              <span>⚙</span> Account Settings
            </button>

            <button onClick={() => goTo("HELP")}>
              <span>?</span> Help Centre
            </button>

            <button className="logout" onClick={logout}>
              <span>↪</span> Log Out
            </button>

          </aside>
        </>
      )}

      {walletError && (
        <div className="error-banner">{walletError}</div>
      )}

      {tradeOutcomeNotice && (
        <div
          role="alert"
          aria-live="assertive"
          style={{
            position: "fixed",
            top: "calc(16px + env(safe-area-inset-top))",
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 99999,
            width: "min(560px, calc(100vw - 28px))",
            boxSizing: "border-box",
            padding: "16px 18px",
            borderRadius: 14,
            border: `2px solid ${tradeOutcomeNotice.outcome === "WIN" ? "#20e58a" : "#ff526b"}`,
            background: tradeOutcomeNotice.outcome === "WIN" ? "linear-gradient(135deg, #063d2b, #101f1a)" : "linear-gradient(135deg, #511b29, #24151b)",
            color: "#ffffff",
            boxShadow: "0 14px 45px rgba(0,0,0,.55)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <span aria-hidden="true" style={{ fontSize: 28, fontWeight: 900, lineHeight: 1, color: tradeOutcomeNotice.outcome === "WIN" ? "#20e58a" : "#ff526b" }}>
              {tradeOutcomeNotice.outcome === "WIN" ? "✓" : "×"}
            </span>
            <strong style={{ fontSize: 13, lineHeight: 1.55 }}>{tradeOutcomeNotice.message}</strong>
          </div>
          <button type="button" aria-label="Dismiss trade notification" onClick={() => setTradeOutcomeNotice(null)} style={{ flex: "0 0 auto", background: "transparent", border: 0, color: "#ffffff", cursor: "pointer", fontSize: 24, lineHeight: 1 }}>×</button>
        </div>
      )}

      <div className="dashboard">
        {activeTab === "TRADE" && (
          <>
            <section className="chart-card trade-card">
              <div className="chart-content-scroll">
              <div
  style={{
    display: "grid",
    gridTemplateColumns: "1.5fr 1fr 1fr",
    gap: "6px",
    alignItems: "center",
    width: "100%",
    minWidth: 0
  }}
>
  <div className="market-selector" style={{ minWidth: 0, gap: "4px" }}>
    <div style={{ minWidth: 0, width: "100%" }}>
      <small>SELECT MARKET</small>
      <select
        value={asset}
        onChange={(e) => setAsset(e.target.value)}
        style={{
          width: "100%",
          minWidth: 0,
          maxWidth: "100%",
          padding: "7px 4px",
          fontSize: "10px"
        }}
      >
       
{ASSETS.map((market) => (
  <option key={market} value={market}>
    {market}
  </option>
))}
      </select>
    </div>
  </div>

  <div
    className="contract-grid"
    style={{
      gridTemplateColumns: "1fr",
      minWidth: 0
    }}
  >
    <button
      className={contract === "EVEN_ODD" ? "contract active" : "contract"}
      onClick={() => setContract("EVEN_ODD")}
    >
      EVEN / ODD
    </button>
  </div>

  <div
    className="contract-grid"
    style={{
      gridTemplateColumns: "1fr",
      minWidth: 0
    }}
  >
    <button
      className={contract === "OVER_UNDER" ? "contract active" : "contract"}
      onClick={() => setContract("OVER_UNDER")}
    >
      OVER / UNDER
    </button>
  </div>
</div>
                       
            <div className="chart">
  <div style={{
    position: "absolute",
    top: "6px",
    left: "6px",
    zIndex: 10,
    display: "flex",
    gap: "3px"
  }}>
    <button
      onClick={() => setChartZoom(z => Math.min(z + 0.2, 2.5))}
      style={{ padding: "3px 8px", fontSize: "11px", minWidth: "25px" }}
    >+</button>

    <button
      onClick={() => setChartZoom(z => Math.max(z - 0.2, 1))}
      style={{ padding: "3px 8px", fontSize: "11px", minWidth: "25px" }}
    >−</button>

    <button
      onClick={() => setChartZoom(1)}
      style={{ padding: "3px 7px", fontSize: "10px" }}
    >Reset</button>
  </div>
               {displayedChartPoints.length > 1 ? (
  <div style={{
    position: "absolute",
    inset: 0,
    overflowX: "auto",
    overflowY: "hidden",
    touchAction: "pan-x",
    scrollbarWidth: "none"
  }}>
    <div style={{
      width: `${chartZoom * 100}%`,
      height: "100%"
    }}>
      <svg
        className="chart-svg"
        style={{
          display: "block",
          width: "100%",
          height: "100%"
        }}
        viewBox="0 0 700 260"
        preserveAspectRatio="none"
      >
                    <defs>
                      <linearGradient
                        id="chartFill"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor={chartColor}
                          stopOpacity=".30"
                        />
                        <stop
                          offset="100%"
                          stopColor={chartColor}
                          stopOpacity="0"
                        />
                      </linearGradient>
                    </defs>

                    {[50, 100, 150, 200].map((y) => (
                      <line
                        key={y}
                        x1="0"
                        y1={y}
                       x2="650"
                        y2={y}
                        stroke={theme === "LIGHT" ? "#d6dfeb" : "#263448"}
                        strokeDasharray="4 6"
                      />
                    ))}

<path
  d={chartCoordinates}
  fill="none"
  stroke={theme === "LIGHT" ? "#2563eb" : "#ffffff"}
  strokeWidth="2"
  strokeLinecap="round"
  strokeLinejoin="round"
  style={{
    filter: theme === "LIGHT"
      ? "drop-shadow(0 0 5px #2563eb)"
      : "drop-shadow(0 0 5px #ffffff)",
  }}
/>
                   
 {displayedChartPoints.length > 0 && (
  <circle
    cx="650"
  cy={currentPriceY}
    r="4"
   fill="#ffff00"
    style={{
   filter: "drop-shadow(0 0 6px #ffff00) drop-shadow(0 0 12px #ffff00)",
    }}
  />
)}
                    {displayedChartPoints.length > 0 && (
 <g
 transform={`translate(565, ${currentPriceY})`}
>
    <rect
      x="0"
      y="-23"
      width="80"
      height="18"
      rx="4"
      fill="#111827"
      stroke={chartColor}
      strokeWidth="1"
    />
    <text
      x="40"
      y="-10"
      textAnchor="middle"
      fill={chartColor}
      fontSize="10"
      fontWeight="700"
    >
     {animatedPriceLabelText}
    </text>
  </g>
)}
     
                {priceLabelValues.map((value, tick) => (
  <text
    key={tick}
    x="660"
    y={205 - (tick / 6) * 180 + 4}
   fill="#9aabc0"
fontSize="11"
fontWeight="400"
  >
  {value.toFixed(priceDigits)}
  </text>
))}
                    {Array.from({ length: 8 }, (_, index) => (
  <text
    key={index}
    x={(index / 7) * 650}
    y="247"
    fill="#9aabc0"
    fontSize="11"
    textAnchor={
      index === 0 ? "start" : index === 7 ? "end" : "middle"
    }
  >
    {index === 7 ? "NOW" : `${7 - index}s`}
  </text>
))}
                    <g>
  <rect
    x="8"
    y="215"
    width="92"
    height="23"
    rx="5"
    fill="#111827"
    opacity="0.9"
  />
  <text
    x="54"
    y="231"
    textAnchor="middle"
    fill="#ffffff"
    fontSize="12"
    fontWeight="700"
  >
   
  </text>
</g>
                </svg>
    </div>
  </div>
) : (
                  <div className="chart-loading">
                    <div className="loader" />
                    {marketLoading
                      ? "LOADING MARKET DATA"
                      : "CHART DATA UNAVAILABLE"}
                  </div>
                )}
                <div className="chart-clock">{chartClock}</div>
              </div>
              
              
              {marketError && (
                <p className="error-text">{marketError}</p>
              )}
          <section style={{
  margin: "0",
  padding: "14px 14px 4px",
  border: "1px solid rgba(148,163,184,.22)",
  borderRadius: "14px",
  background: "rgba(15,23,42,.45)"
}}>
  <div
  style={{
    display: "grid",
    gridTemplateColumns: "repeat(10, minmax(0, 1fr))",
    gap: "3px",
    width: "100%",
    alignItems: "start"
  }}
>
 {digitStats.map(({
  digit,
  count,
  actualPercentage,
  balancedPercentage
}) => (
    <div
      key={digit}
     title={`${digit}: Balanced ${balancedPercentage.toFixed(1)}%, Actual ${actualPercentage.toFixed(1)}%, Count ${count}`}
      style={{
        minWidth: 0,
        textAlign: "center"
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: "36px",
          aspectRatio: "1",
          borderRadius: "50%",
          padding: "2px",
          margin: "0 auto 5px",
         background: liveDigitGlowColor !== null && rightSideIndicatorDigit === digit
            ? liveDigitGlowColor
            : outcomeDigitHighlight?.digit === digit
              ? outcomeDigitHighlight.outcome === "WIN" ? "#00ff66" : "#ff1744"
              : `conic-gradient(${digit === highestDigit ? "#22c55e" : digit === lowestDigit ? "#ef4444" : digit % 2 === 0 ? "#a78bfa" : "#38bdf8"} ${balancedPercentage}%, rgba(148,163,184,.18) 0)`,
         boxShadow: liveDigitGlowColor !== null && rightSideIndicatorDigit === digit
           ? liveDigitGlowColor === "#00ff66"
             ? "0 0 14px 7px rgba(0,255,102,1), 0 0 32px 16px rgba(0,255,102,.98), 0 0 56px 22px rgba(0,255,102,.8)"
             : "0 0 14px 7px rgba(255,23,68,1), 0 0 32px 16px rgba(255,23,68,.98), 0 0 56px 22px rgba(255,23,68,.8)"
           : outcomeDigitHighlight?.digit === digit
             ? outcomeDigitHighlight.outcome === "WIN"
               ? "0 0 14px 6px rgba(0,255,102,1), 0 0 30px 14px rgba(0,255,102,.95), 0 0 52px 20px rgba(0,255,102,.75)"
               : "0 0 14px 6px rgba(255,23,68,1), 0 0 30px 14px rgba(255,23,68,.95), 0 0 52px 20px rgba(255,23,68,.75)"
             : digit === highestDigit
               ? "0 0 8px rgba(34,197,94,.9), 0 0 18px rgba(34,197,94,.75), 0 0 30px rgba(34,197,94,.5)"
               : digit === lowestDigit
                 ? "0 0 8px rgba(239,68,68,.9), 0 0 18px rgba(239,68,68,.75), 0 0 30px rgba(239,68,68,.5)"
                 : "none"
        }}
      >
        <div
  style={{
    width: "100%",
    height: "100%",
    borderRadius: "50%",
    background: liveDigitGlowColor !== null && rightSideIndicatorDigit === digit
      ? liveDigitGlowColor
      : outcomeDigitHighlight?.digit === digit
        ? outcomeDigitHighlight.outcome === "WIN" ? "#00ff66" : "#ff1744"
        : "#0f172a",
    transition: "background 180ms ease, box-shadow 180ms ease",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    position: "relative"
  }}
>
  <strong style={{ fontSize: "13px" }}>
    {digit}
  </strong>
          {rightSideIndicatorDigit === digit && (
  <span
    title={`Selected chart price: ${selectedPriceLabelText}`}
    style={{
      position: "absolute",
      top: "2px",
      right: "2px",
      width: "7px",
      height: "7px",
      borderRadius: "50%",
      background: "#fbbf24",
      boxShadow: "0 0 7px #fbbf24",
      zIndex: 5
    }}
  />
)}
        <span style={{
  fontSize: "8px",
  fontWeight: 700,
  color: "#cbd5e1",
  lineHeight: 1
}}>
  {balancedPercentage.toFixed(1)}%
</span>

<span style={{
  fontSize: "6px",
  color: "#94a3b8",
  lineHeight: 1,
  marginTop: "2px"
}}>
  ACT {actualPercentage.toFixed(1)}%
</span>

 
   
</div>
        
      </div> 
  
    </div>
  ))}
</div>
              </section>
                </div>      
           
 <div className="direction-grid" style={{ margin: "0" }}>
  <button
    className={tradeMode === "AUTO" ? "direction active" : "direction"}
    onClick={() => setTradeMode("AUTO")}
  >
    AUTO 
  </button>

  <button
    className={tradeMode === "MANUAL" ? "direction active" : "direction"}
    onClick={() => setTradeMode("MANUAL")}
  >
    MANUAL
  </button>
</div>
        
           {tradeMode === "AUTO" ? (
  <div
    className="auto-controls"
    style={{
      display: "grid",
      gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
      gap: "8px",
      margin: "12px 0"
    }}
  >
    <div className="target-profit-control">
      <label>Target Profit ($)</label>
      <input
        type="number"
        min="1"
        value={profitTarget}
        onChange={(e) => setProfitTarget(e.target.value)}
        placeholder="100"
        disabled={autoTrading}
      />
    </div>

    <div className="stop-loss-control">
      <label>Stop Loss ($)</label>
      <input
        type="number"
        min="1"
        value={stopLoss}
        onChange={(e) => setStopLoss(e.target.value)}
        placeholder="999"
        disabled={autoTrading}
      />
    </div>

    <div className="multiplier-control">
      <label style={{ color: "#facc15" }}>Multiplier (2×–10×)</label>
      <input
        type="number"
        min="2"
        max="10"
        step="1"
        value={multiplier}
        onChange={(e) => setMultiplier(e.target.value)}
        disabled={autoTrading}
        style={{ width: "100%", color: "#facc15", borderColor: "#d4a017", accentColor: "#facc15" }}
      />
    </div>
  </div>
) : (
  <div className="multiplier-control" style={{ display: "grid", gridTemplateColumns: "1fr auto", alignItems: "center", gap: "10px", margin: "10px 0" }}>
    <label style={{ color: "#facc15" }}>Multiplier (2×–10×)</label>
    <input
      type="number"
      min="2"
      max="10"
      step="1"
      value={multiplier}
      onChange={(e) => setMultiplier(e.target.value)}
      disabled={autoTrading}
      style={{ width: "84px", color: "#facc15", borderColor: "#d4a017", accentColor: "#facc15" }}
    />
  </div>
)}
                

              <div className="amount-input">
                <span>$</span>
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>

              <div className="quick-amounts">
                {[1,5,10,25,50,100].map((value) => (
                  <button
                    key={value}
                    className={amount === String(value) ? "quick active" : "quick"}
                    onClick={() => setAmount(String(value))}
                  >
                    ${value}
                  </button>
                ))}
              </div>
              {activeCashOutTrade && (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "8px",
      background: "#111827",
      border: "1px solid #263449",
      borderRadius: "6px",
      padding: "3px 6px",
      marginBottom: "7px",
      minHeight: "22px",
      width: "100%",
      boxSizing: "border-box"
    }}
  >
 <div
  style={{
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: "3px",
    fontSize: "10px",
    lineHeight: 1.1,
    fontWeight: 900,
    color:
      activeCashOutTrade &&
      liveTradeQuote?.tradeId === String(activeCashOutTrade.id)
        ? Number(liveTradeQuote.netResult) >= 0
          ? "#34d9a3"
          : "#fb668b"
        : "#fbbf24"
  }}
>
  {activeCashOutTrade &&
  liveTradeQuote?.tradeId === String(activeCashOutTrade.id) ? (
    <span>
      LIVE P/L: {Number(liveTradeQuote.netResult) >= 0 ? "+" : "-"}$
      {Math.abs(Number(liveTradeQuote.netResult)).toFixed(2)}
    </span>
  ) : activeCashOutTrade ? (
    <span>CALCULATING LIVE P/L...</span>
  ) : null}
</div>
  </div>
)}
              {activeCashOutTrade ? (
  <div className="direction-grid even-odd-grid">
    <button
      type="button"
      className="direction cash-out-button"
      style={{
        gridColumn: "1 / -1",
        background: "linear-gradient(100deg, #d6b56d, #8f6b2e)",
        border: "1px solid #f0cf82",
        color: "#111827",
        minHeight: "48px",
        fontWeight: 900
      }}
      onClick={() => void cashOutTrade(String(activeCashOutTrade.id))}
      disabled={loading}
    >
      CASH OUT
      <small>Close your active trade</small>
    </button>
  </div>
) : (
            <>
                                    
             {contract === "EVEN_ODD" && (
  <div className="direction-grid even-odd-grid">
    <button
      type="button"
      className={
        isAutoStopButton("EVEN_ODD", "EVEN")
          ? "direction even auto-stop"
          : isPendingOption("EVEN_ODD", "EVEN")
            ? "direction even pending"
            : isSelectedOption("EVEN_ODD", "EVEN")
              ? "direction even selected"
              : "direction even"
      }
      onClick={() => handleTradeButtonClick("EVEN_ODD", "EVEN")}
      disabled={loading && !autoTrading}
    >
      EVEN
      <small>${(Number(amount || 0) * 1.95).toFixed(2)}</small>
    </button>

    <button
      type="button"
      className={
        isAutoStopButton("EVEN_ODD", "ODD")
          ? "direction odd auto-stop"
          : isPendingOption("EVEN_ODD", "ODD")
            ? "direction odd pending"
            : isSelectedOption("EVEN_ODD", "ODD")
              ? "direction odd selected"
              : "direction odd"
      }
      onClick={() => handleTradeButtonClick("EVEN_ODD", "ODD")}
      disabled={loading && !autoTrading}
    >
      ODD
      <small>${(Number(amount || 0) * 1.95).toFixed(2)}</small>
    </button>
  </div>
)}

{contract === "OVER_UNDER" && (
  <div className="over-under-panel">
    <label>Prediction</label>

    <div className="direction-grid">
      <button
        type="button"
        className={
          isAutoStopButton("OVER_UNDER", "OVER")
            ? "direction over auto-stop"
            : isPendingOption("OVER_UNDER", "OVER")
              ? "direction over pending"
              : isSelectedOption("OVER_UNDER", "OVER")
                ? "direction over selected"
                : "direction over"
        }
        onClick={() => handleTradeButtonClick("OVER_UNDER", "OVER")}
        disabled={loading && !autoTrading}
      >
        OVER 5
        <small>6, 7, 8, 9 win</small>
      </button>

      <button
        type="button"
        className={
          isAutoStopButton("OVER_UNDER", "UNDER")
            ? "direction under auto-stop"
            : isPendingOption("OVER_UNDER", "UNDER")
              ? "direction under pending"
              : isSelectedOption("OVER_UNDER", "UNDER")
                ? "direction under selected"
                : "direction under"
        }
        onClick={() => handleTradeButtonClick("OVER_UNDER", "UNDER")}
        disabled={loading && !autoTrading}
      >
        UNDER 4
        <small>0, 1, 2, 3 win</small>
      </button>
    </div>

    <div className="ou-settings-grid">
      <div>
       <div>
 

</div>
      </div>

      {accountMode === "REAL" && (
        <div>
          <label>Duration</label>
          <select
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          >
            <option value="5">5 seconds</option>
            <option value="10">10 seconds</option>
            <option value="15">15 seconds</option>
            <option value="30">30 seconds</option>
            <option value="60">1 minute</option>
          </select>
        </div>
      )}
    </div>

    <div className="ou-payout">
      Estimated payout: 
      <strong>
        ${(Number(amount || 0) * Number(multiplier || 2) * 1.95).toFixed(2)}
      </strong>
    </div>

    <div className="ou-results">
      <label>LAST 5 OVER / UNDER RESULTS</label>

      <div className="ou-results-row">
        {trades
          .filter((trade) =>
            trade.contract_type === "OVER_UNDER" &&
            trade.status !== "PENDING"
          )
          .slice(0, 5)
          .map((trade) => (
            <span
              key={trade.id}
              className={
                trade.status === "WON" ? "ou-won" : "ou-lost"
              }
            >
              {trade.status === "WON" ? "WON" :
               trade.status === "LOST" ? "LOST" : "REF"}
            </span>
          ))}
      </div>
    </div>
  </div>
)}
              {contract === "MATCHES_DIFFERS" && (
                <>
                
                </>
              )}
              </>
)}
                               
             {tradeMode === "AUTO" && (
  <div className="auto-controls">
    <p>{autoMessage}</p>
  </div>
)}
                                     

              {message && (
                <div className="trade-message">{message}</div>
              )}

              
            </section>
          </>
        )}

        {activeTab === "AI" && (
          <section className="placeholder-card">
            <div className="ai-icon">✦</div>
            <span className="section-label">AUREVEX MARKET INTELLIGENCE</span>
            <h2>BEST VOLATILITY SCANNER</h2>
            <p>
              Scans all 10 AUREVEX volatility markets and ranks them by measured
              percentage price movement from their latest chart history.
            </p>
            <p className="empty-state">
              Results describe recent volatility, not guaranteed trade direction or profit.
            </p>
            <button className="primary-button" onClick={runVolatilityScan} style={{ width: "100%", margin: "12px 0" }}>
              {scanLoading ? "STOP SCAN" : "✦ SCAN BEST VOLATILITY"}
            </button>
            {scanMessage && <p style={{ margin: "12px 0" }}>{scanMessage}</p>}
            {scanResults.length > 0 && (
              <>
                <div className="stat-card" style={{ textAlign: "left", margin: "18px 0" }}>
                  <span className="section-label">#1 MOST VOLATILE MARKET</span>
                  <h2>{scanResults[0].asset}</h2>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 12, marginTop: 14 }}>
                    <div><small>MEASURED VOLATILITY</small><h3>{scanResults[0].volatility.toFixed(4)}%</h3></div>
                    <div><small>OBSERVED PRICE RANGE</small><h3>{scanResults[0].range.toFixed(4)}%</h3></div>
                    <div><small>RECENT TREND</small><h3>{scanResults[0].trend}</h3></div>
                    <div><small>PRICE CHANGES</small><h3>{scanResults[0].sampleSize}</h3></div>
                  </div>
                  <button className="primary-button" onClick={loadBestVolatility} style={{ width: "100%", marginTop: 18 }}>
                    OPEN BEST VOLATILITY ON CHART
                  </button>
                </div>
                <h3 style={{ marginTop: 18 }}>Market rankings</h3>
                {scanResults.map((item, index) => (
                  <div className="trade-row" key={item.asset}>
                    <div><strong>#{index + 1} · {item.asset}</strong><small>Trend: {item.trend} · Range: {item.range.toFixed(4)}%</small></div>
                    <strong>{item.volatility.toFixed(4)}%</strong>
                  </div>
                ))}
              </>
            )}
          </section>
        )}
        {activeTab === "POSITIONS" && (
          <section className="positions-card">
            <span className="section-label">YOUR ACTIVITY</span>
            <h2>Open Positions</h2>
            <div
  style={{
    display: "flex",
    gap: "8px",
    flexWrap: "wrap",
    margin: "14px 0"
  }}
>
  {(["ALL", "WON", "LOST", "CASHED_OUT"] as const).map((filter) => (
    <button
      key={filter}
      type="button"
      onClick={() => setHistoryFilter(filter)}
      style={{
        padding: "9px 13px",
        borderRadius: "8px",
        border: "1px solid #334155",
        background: historyFilter === filter ? "#16a085" : "#172438",
        color: "#ffffff",
        fontWeight: 600
      }}
    >
      {filter === "CASHED_OUT" ? "CASHED OUT" : filter}
    </button>
  ))}
</div>
            {accountMode === "REAL" && (
  <>
    <h2>REAL Open Positions</h2>

    {realTradesError && (
      <p className="empty-state">{realTradesError}</p>
    )}

 {realTrades.filter((trade) => trade.status === "OPEN").length === 0 && (
  <p className="empty-state">No open REAL test trades.</p>
)}

{realTrades
  .filter((trade) => trade.status === "OPEN")
  .map((trade) => (
        <div className="trade-row" key={trade.id}>
         <div>
  <strong>{trade.asset}</strong>
  <small>{trade.contract_type} · {trade.direction}</small>
  <small>
    Consecutive Loss: $
    {Number(trade.consecutive_loss_usd ?? 0).toFixed(2)}
  </small>
  <small>
    Session Net: 
    {Number(trade.session_net_profit_usd ?? 0) >= 0 ? "+" : "-"}$
    {Math.abs(Number(trade.session_net_profit_usd ?? 0)).toFixed(2)}
  </small>
  <small>
    Movements: {Number(trade.processed_movement_count ?? 0)}
  </small>
</div>
          <div>
           <strong>
  {usdPerKes === null
    ? "Loading rate..."
    : `${(Number(trade.amount) * Number(trade.risk_multiplier ?? 1) * usdPerKes).toFixed(2)}`}
</strong>
           <small>CUMULATIVE SESSION · Per-second settlement</small>
          </div>
         <button
  className="direction even pending"
  onClick={() => cashOutTrade(String(trade.id))}
  disabled={loading}
>
  CASH OUT
</button>
        </div>
      ))}

    <h2 className="history-title">REAL Trade History</h2>

   {filteredRealTrades.length === 0 && (
  <p className="empty-state">No matching REAL test trades.</p>
)}

{filteredRealTrades.map((trade: any) => {
  const baseStakeKES = Number(trade.amount ?? 0);
  const riskMultiplier = Number(trade.risk_multiplier ?? 1);
  const stakeKES = baseStakeKES * riskMultiplier;
  const payoutKES = Number(trade.payout ?? 0);
  const profitKES = Number(trade.profit ?? 0);

  const stakeUSD =
    usdPerKes !== null ? stakeKES * usdPerKes : null;

  const payoutUSD =
    usdPerKes !== null ? payoutKES * usdPerKes : null;

  const profitUSD =
    usdPerKes !== null ? profitKES * usdPerKes : null;

  const outcome =
    profitKES > 0
      ? "WON"
      : profitKES < 0
        ? "LOST"
        : "CLOSED";

  const displayStatus =
    trade.status === "CASHED_OUT"
      ? `CASHED OUT · ${outcome}`
      : trade.status;

  const statusClass =
    trade.status === "WON" ||
    (trade.status === "CASHED_OUT" && profitKES > 0)
      ? "won"
      : trade.status === "LOST" ||
          (trade.status === "CASHED_OUT" && profitKES < 0)
        ? "lost"
        : "pending";

  return (
    <div className="trade-row" key={trade.id}>
      <div>
        <strong>{trade.asset}</strong>
        <small>
          {trade.contract_type} · {trade.direction}
        </small>
        <small>
          Entry digit: {trade.entry_digit ?? "—"} ·
          Final digit: {trade.expiry_digit ?? "—"}
        </small>
        <small>Multiplier: {riskMultiplier}× · Base stake: KES {baseStakeKES.toFixed(2)}</small>
      </div>

      <div>
        <strong>
          {stakeUSD === null
            ? "Loading rate..."
            : `Stake: $${stakeUSD.toFixed(2)}`}
        </strong>

        <small>
          {payoutUSD === null || profitUSD === null
            ? "Loading exchange rate..."
            : `Payout: $${payoutUSD.toFixed(2)} · Net: ${
                profitUSD >= 0 ? "+" : ""
              }$${profitUSD.toFixed(2)}`}
        </small>
      </div>

      <span className={statusClass}>
        {displayStatus}
      </span>
    </div>
  );
})}
  </>
)}

            {accountMode === "DEMO" && (
  <>
            {pending.length === 0 && (
              <p className="empty-state">No open demo trades.</p>
            )}

            {pending.map((trade) => (
  <div className="trade-row" key={trade.id}>
    <div>
      <strong>{trade.asset}</strong>
      <small>{trade.contract_type} · {trade.direction}</small>
    </div>

    <div>
      <strong>${trade.amount}</strong>
      <small>Open until cash out or AUTO limit</small>
    </div>

    <button
      className="direction even pending"
      onClick={() => cashOutTrade(String(trade.id))}
      disabled={loading}
    >
      CASH OUT
    </button>
  </div>
))}
           
    </>
)}
               
          </section>
        )}

        {activeTab === "HISTORY" && accountMode === "REAL" && (
          <section className="positions-card">
            <span className="section-label">AUREVEX PERFORMANCE</span>
            <h2>Historical Analysis</h2>
            <p className="empty-state">
              Your completed {accountMode === "REAL" ? "REAL" : "DEMO"} trades, results and performance.
              {accountMode === "REAL" ? " Figures are converted from KES to USD where the exchange rate is available." : " Demo results use virtual funds only."}
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10, margin: "16px 0" }}>
              <div className="stat-card"><small>COMPLETED TRADES</small><h2>{analysisTrades.length}</h2></div>
              <div className="stat-card"><small>WIN RATE</small><h2>{analysisWinRate.toFixed(1)}%</h2></div>
              <div className="stat-card"><small>WINS / LOSSES</small><h2>{analysisWins} / {analysisLosses}</h2><small>{analysisFlat} break-even</small></div>
              <div className="stat-card"><small>NET RESULT</small><h2 style={{ color: analysisNet >= 0 ? "#20c997" : "#ef6464" }}>{analysisNet >= 0 ? "+" : "-"}${Math.abs(analysisNet).toFixed(2)}</h2></div>
              <div className="stat-card"><small>TOTAL STAKED</small><h2>${analysisStaked.toFixed(2)}</h2></div>
              <div className="stat-card"><small>AVERAGE RESULT</small><h2>{analysisTrades.length ? (analysisNet / analysisTrades.length >= 0 ? "+" : "-") + "$" + Math.abs(analysisNet / analysisTrades.length).toFixed(2) : "$0.00"}</h2></div>
            </div>
            <h3 style={{ marginTop: 20 }}>Performance by contract</h3>
            {analysisByType.map((item) => (
              <div className="trade-row" key={item.type}>
                <div><strong>{item.type === "EVEN_ODD" ? "Even / Odd" : "Over / Under"}</strong><small>{item.count} completed trades</small></div>
                <strong style={{ color: item.net >= 0 ? "#20c997" : "#ef6464" }}>{item.net >= 0 ? "+" : "-"}${Math.abs(item.net).toFixed(2)}</strong>
              </div>
            ))}
            <h3 style={{ marginTop: 20 }}>Best and worst trades</h3>
            {analysisBest ? (
              <div className="trade-row"><div><strong>Best result · {analysisBest.asset}</strong><small>{analysisBest.contract_type} · {analysisBest.direction}</small></div><strong style={{ color: "#20c997" }}>+${analysisBest.analysisProfitUSD.toFixed(2)}</strong></div>
            ) : <p className="empty-state">No completed trades to analyse yet.</p>}
            {analysisWorst && analysisWorst.id !== analysisBest?.id && (
              <div className="trade-row"><div><strong>Lowest result · {analysisWorst.asset}</strong><small>{analysisWorst.contract_type} · {analysisWorst.direction}</small></div><strong style={{ color: "#ef6464" }}>{analysisWorst.analysisProfitUSD >= 0 ? "+" : "-"}${Math.abs(analysisWorst.analysisProfitUSD).toFixed(2)}</strong></div>
            )}
            <h3 style={{ marginTop: 20 }}>Recent trade history</h3>
            {analysisTrades.length === 0 && <p className="empty-state">Your completed trades will appear here.</p>}
            {analysisTrades.slice(0, 20).map((trade: any) => (
              <div className="trade-row" key={trade.id}>
                <div><strong>{trade.asset}</strong><small>{trade.contract_type} · {trade.direction}</small><small>{new Date(trade.settled_at || trade.created_at).toLocaleString()}</small></div>
                <div style={{ textAlign: "right" }}><strong style={{ color: trade.analysisProfitUSD >= 0 ? "#20c997" : "#ef6464" }}>{trade.analysisProfitUSD >= 0 ? "+" : "-"}${Math.abs(trade.analysisProfitUSD).toFixed(2)}</strong><small>{trade.status}</small></div>
              </div>
            ))}
          </section>
        )}

        {activeTab === "WALLET" && accountMode === "DEMO" && (
          <section className="page-card">
            <span className="section-label">VIRTUAL ACCOUNT</span>
            <h2>Demo Wallet</h2>

            <div className="wallet-balance-card">
              <small>AVAILABLE VIRTUAL BALANCE</small>
              <strong>
                {walletBalance === null
                  ? "Loading..."
                  : `$${walletBalance.toFixed(2)}`}
              </strong>
              <span>DEMO FUNDS ONLY</span>
            </div>

            <div className="notice-card">
              <strong>Demo wallet notice</strong>
              <p>
                This is a simulation using virtual funds only.
                No real deposits are collected and no real withdrawals
                or payouts are sent.
              </p>
            </div>

            <h3>Demo transaction amount (USD)</h3>
            <input
              type="number"
              min="5"
              max="5000"
              step="0.01"
              value={walletActionAmount}
              onChange={(e) => setWalletActionAmount(e.target.value)}
              placeholder="Enter amount"
            />

            <button
              className="trade-submit"
              disabled
              onClick={() => submitWalletAction("DEPOSIT")}
            >
              {walletActionLoading ? "PROCESSING..." : "ADD DEMO FUNDS"}
            </button>

            <button
              className="trade-submit"
              disabled
              onClick={() => submitWalletAction("WITHDRAWAL")}
            >
              {walletActionLoading ? "PROCESSING..." : "WITHDRAW DEMO FUNDS"}
            </button>

            {walletActionMessage && (
              <div className="trade-message">
                {walletActionMessage}
              </div>
            )}

            {walletError && (
              <div className="trade-message">{walletError}</div>
            )}

            <h3>Wallet transaction history</h3>

            {walletTransactions.length === 0 ? (
              <p className="empty-state">
                No demo wallet transactions yet.
              </p>
            ) : (
              walletTransactions.map((transaction) => (
                <div className="trade-row" key={transaction.id}>
                  <div>
                    <strong>
                      {transaction.transaction_type === "DEMO_CREDIT"
                        ? "Demo deposit"
                        : transaction.transaction_type === "DEMO_DEBIT"
                          ? "Demo withdrawal"
                          : transaction.transaction_type}
                    </strong>
                    <small>
                      {new Date(transaction.created_at).toLocaleString()}
                    </small>
                  </div>
                  <div>
                    <strong>
                      {transaction.transaction_type === "DEMO_CREDIT"
                        ? "+"
                        : "-"}
                      ${Number(transaction.amount).toFixed(2)}
                    </strong>
                  </div>
                </div>
              ))
            )}
          </section>
        )}

       {activeTab === "WALLET" && accountMode === "REAL" && (
  <section className="page-card">
    <span className="section-label">REAL ACCOUNT</span>
    <h2>Real Wallet</h2>

    <div className="wallet-balance-card">
      <small>AVAILABLE BALANCE</small>

  <strong>
  {realWalletBalance === null || usdPerKes === null
    ? realWalletError || "Loading..."
    : `$${(realWalletBalance * usdPerKes).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })}`}
</strong>

{realWalletDisplayOffset > 0 && (
  <small style={{ display: "block", marginTop: "8px", color: "#d6a93a" }}>
    Display-only amount (not real funds): $
    {realWalletDisplayOffset.toFixed(2)}
  </small>
)}
   
    </div>

    <h3>M-Pesa phone number</h3>

    <input
      type="tel"
      value={palplussPhone}
      onChange={(e) => setPalplussPhone(e.target.value)}
      placeholder="07XXXXXXXX or 2547XXXXXXXX"
      disabled={palplussLoading}
    />

   <h3>Amount (USD)</h3>

<input
  type="number"
  min="5"
  step="0.01"
  value={palplussAmount}
  onChange={(e) => setPalplussAmount(e.target.value)}
  placeholder="Enter amount in USD"
  disabled={palplussLoading}
/>

<div className="notice-card">
  <strong>KES equivalent</strong>
  <p>
    {Number(palplussAmount) >= 5 && usdPerKes
      ? `Approximately KES ${Math.ceil(
          Number(palplussAmount) / usdPerKes
        ).toLocaleString("en-KE")}`
      : "Minimum amount is $5 USD."}
  </p>
  <small>
    Conversion uses the latest available exchange rate.
  </small>
</div>

    <button
      className="trade-submit"
      disabled={palplussLoading}
      onClick={() => submitPalplussWalletAction("DEPOSIT")}
    >
      {palplussLoading ? "PROCESSING..." : "DEPOSIT WITH M-PESA"}
    </button>

    <button
      className="trade-submit"
      disabled={palplussLoading}
      onClick={() => submitPalplussWalletAction("WITHDRAWAL")}
    >
      {palplussLoading ? "PROCESSING..." : "WITHDRAW TO M-PESA"}
    </button>

    {palplussMessage && (
      <div className="trade-message">
        {palplussMessage}
      </div>
    )}

    {realWalletError && (
      <div className="trade-message">
        {realWalletError}
      </div>
    )}

    <div className="notice-card">
     
      <p>
        Only submit a deposit when you are ready to pay
        using your M-Pesa account. A successful STK request
        sends a real payment prompt to the phone number entered.
      </p>
    </div>
  </section>
)}
        {activeTab === "PROFILE" && (
          <section className="page-card">
            <span className="section-label">YOUR ACCOUNT</span>
            <h2>My Profile</h2>

            <div className="profile-avatar">A</div>

            <label>Display name</label>
            <input
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
            />

           <label>Email address</label>
<input
  value={profileEmail}
  readOnly
/>
           <button
  className="trade-submit"
  onClick={saveProfile}
  disabled={profileSaving}
>
  {profileSaving ? "SAVING..." : "SAVE PROFILE"}
</button>

{profileMessage && (
  <p className="preview-note">{profileMessage}</p>
)}

            <div className="notice-card">
              <strong>Account type</strong>
              <p>Demo trader · Virtual balance · No real-money transactions</p>
            </div>
          </section>
        )}

        {activeTab === "SETTINGS" && (
          <section className="page-card">
            <span className="section-label">PREFERENCES</span>
            <h2>Account Settings</h2>

            <a
              href="/settings"
              className="settings-row"
              style={{
                textDecoration: "none",
                color: "inherit"
              }}
            >
              <div>
                <strong>Change Password</strong>
                <small>Update your account password securely</small>
              </div>
              <span className="coming-soon">OPEN →</span>
            </a>

            <div className="settings-row">
              <div>
                <strong>Notifications</strong>
                <small>Trade and account notifications</small>
              </div>
              <span className="coming-soon">COMING SOON</span>
            </div>

            <div className="settings-row">
              <div>
                <strong>Appearance</strong>
                <small>Dark AUREVEX theme</small>
              </div>
              <span className="coming-soon">ACTIVE</span>
            </div>
          </section>
        )}

        {activeTab === "HELP" && (
          <section className="page-card">
            <span className="section-label">SUPPORT</span>
            <h2>AUREVEX AI Assistant</h2>

            <div
              style={{
                background: "#080f1c",
                border: "1px solid #263449",
                borderRadius: "16px",
                overflow: "hidden",
                marginTop: "16px"
              }}
            >
              <div
                style={{
                  padding: "16px",
                  display: "flex",
                  alignItems: "center",
                  gap: "12px",
                  borderBottom: "1px solid #263449"
                }}
              >
                <div
                  style={{
                    width: "40px",
                    height: "40px",
                    borderRadius: "50%",
                    background: "#123b35",
                    color: "#42e6b0",
                    display: "grid",
                    placeItems: "center",
                    fontSize: "20px"
                  }}
                >
                  ✦
                </div>

                <div>
                  <strong>AUREVEX AI</strong>
                  <div style={{ color: "#42e6b0", fontSize: "12px" }}>
                    Assistant preview
                  </div>
                </div>
              </div>

              <div style={{ padding: "18px", minHeight: "230px" }}>
                <div
                  style={{
                    display: "inline-block",
                    maxWidth: "90%",
                    background: "#172438",
                    border: "1px solid #2b3d55",
                    borderRadius: "14px",
                    padding: "14px",
                    color: "#e5edf8",
                    lineHeight: "1.6",
                    fontSize: "14px"
                  }}
                >
                  Hello! Welcome to AUREVEX. 👋

                  <br /><br />

                  I'm your AUREVEX AI Assistant. I'm here to help you
                  understand the platform and explore its features .

                  <br /><br />

                  How can I help you today?
                </div>
              </div>

              <div
                style={{
                  display: "flex",
                  gap: "8px",
                  padding: "12px",
                  borderTop: "1px solid #263449"
                }}
              >
                <input
                  type="text"
                  placeholder="Message AUREVEX AI..."
                  disabled
                  style={{
                    flex: 1,
                    minWidth: 0,
                    borderRadius: "10px",
                    padding: "12px",
                    background: "#111c2c",
                    color: "#9aa9bd",
                    border: "1px solid #263449"
                  }}
                />

                <button
                  type="button"
                  disabled
                  style={{
                    border: 0,
                    borderRadius: "10px",
                    padding: "0 16px",
                    background: "#167b65",
                    color: "#ffffff",
                    fontWeight: 700,
                    opacity: 0.65
                  }}
                >
                  Send
                </button>
              </div>
            </div>

            <p style={{ color: "#8795a9", fontSize: "12px", marginTop: "12px" }}>
              AI Assistant preview.
            </p>
          </section>
        )}
      </div>

      {walletModal && (
        <div
          className="modal-backdrop"
          onClick={() => setWalletModal(false)}
        >
          <section
            className="wallet-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              className="modal-close"
              onClick={() => setWalletModal(false)}
            >
              ×
            </button>

            <span className="section-label">DEMO WALLET</span>
            <h2>Add virtual funds</h2>
            <p>Choose an amount to preview a demo top-up.</p>

            <div className="quick-amounts modal-amounts">
              {[100,250,500,1000].map((value) => (
                <button className="quick" key={value} disabled>
                  ${value}
                </button>
              ))}
            </div>

            <div className="notice-card">
              <strong>Not connected yet</strong>
              <p>
                These are sample options only. They will not change
                your balance until a secure demo-wallet feature is implemented.
              </p>
            </div>

            <button
              className="trade-submit"
              onClick={() => setWalletModal(false)}
            >
              CLOSE
            </button>
          </section>
        </div>
      )}

      <nav className="bottom-nav">
        <button
          className={activeTab === "TRADE" ? "nav-item active" : "nav-item"}
          onClick={() => goTo("TRADE")}
        >
          <span>⌁</span>Trade
        </button>

        <button
          className={activeTab === "AI" ? "nav-item active" : "nav-item"}
          onClick={() => goTo("AI")}
        >
          <span>✦</span>AI
        </button>

        <button
          className={activeTab === "POSITIONS" ? "nav-item active" : "nav-item"}
          onClick={() => goTo("POSITIONS")}
        >
          <span>◷</span>Positions
        </button>

        <button
          className={activeTab === "WALLET" ? "nav-item active" : "nav-item"}
          onClick={() => goTo("WALLET")}
        >
          <span>◉</span>Wallet
        </button>

        {accountMode === "REAL" && (
          <button
            className={activeTab === "HISTORY" ? "nav-item active" : "nav-item"}
            onClick={() => goTo("HISTORY")}
          >
            <span>▤</span>History
          </button>
        )}
      
      </nav>

 

      <style jsx>{`
       
        * { box-sizing: border-box; }
        button, input, select { font: inherit; }
        button { cursor: pointer; }

        .topbar {
          height: 72px;
          padding: 0 4%;
          display: flex;
          align-items: center;
          justify-content: space-between;
          background: #101827;
          border-bottom: 1px solid #263448;
          position: sticky;
          top: 0;
          z-index: 20;
        }

        .brand {
          display: flex;
          align-items: center;
          gap: 10px;
          color: #fff;
          font-size: 19px;
          font-weight: 900;
          letter-spacing: 2px;
        }

        .brand-button { background: transparent; border: 0; }

        .brand-icon {
          width: 34px;
          height: 34px;
          display: grid;
          place-items: center;
          background: linear-gradient(135deg,#9b5cff,#5433c7);
          border-radius: 10px;
          color: white;
          font-weight: 900;
          font-size: 20px;
        }

        .menu-button {
          background: transparent;
          color: #e6eaff;
          border: 0;
          font-size: 24px;
        }

        .header-actions { display: flex; align-items: center; gap: 12px; }

        .balance {
          display: flex;
          flex-direction: column;
          text-align: right;
          gap: 4px;
        }

        .balance-button { background: transparent; border: 0; color: white; }
        .balance small, .market-price small { color: #8795ad; font-size: 9px; letter-spacing: 1px; }
        .balance strong { font-size: 15px; color: #34d9a3; }

        .demo-label, .demo-tag {
          background: #263b32;
          color: #47e0aa;
          border: 1px solid #28634c;
          padding: 6px 9px;
          border-radius: 6px;
          font-size: 10px;
          font-weight: 800;
        }

        .market-strip {
  min-height: 78px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  padding: 12px 4%;
  background: #0b0e13;
  border-bottom: 1px solid #5c4b27;
}

        .market-selector { display: flex; align-items: center; gap: 12px; }

       .market-icon {
  width: 38px;
  height: 38px;
  display: grid;
  place-items: center;
  background: #292414;
  color: #d6b56d;
  border: 1px solid #5c4b27;
  border-radius: 10px;
  font-size: 22px;
} 

        .market-selector small, .market-price small {
          display: block;
          margin-bottom: 5px;
          color: #8795ad;
          font-size: 9px;
          letter-spacing: 1px;
        }

        .market-selector select {
  color: #e5c477;
  background: #111318;
  border: 1px solid #5c4b27;
  border-radius: 7px;
  padding: 7px 10px;
  outline: 0;
  font-weight: 800;
  cursor: pointer;
}

        .market-selector option { color: #111827; }
        .market-price strong {
  font-size: 22px;
  font-weight: 800;
  letter-spacing: 0.5px;
}
        .positive, .won { color: #34d9a3; }
        .negative, .lost { color: #fb668b; }

        .market-status, .live-tag {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #42d9a5;
          font-size: 10px;
          font-weight: 800;
        }

        .pulse {
          display: inline-block;
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #35dba5;
          box-shadow: 0 0 10px #35dba5;
        }

       .dashboard {
  flex: 1;
  min-height: 0;
  width: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
}

        .chart-card, .trade-card, .positions-card, .page-card, .placeholder-card {
  background: #0d1016;
  border: 1px solid #3b3220;
  border-radius: 14px;
  padding: 22px;
  min-width: 0;
}

        .card-heading, .trade-title {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }

        .section-label {
  color: #d6b56d;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 1.5px;
}

        h2 { margin: 7px 0; font-size: 21px; }
        .card-heading small { color: #8997ad; font-size: 12px; }

        .timeframes {
          display: flex;
          gap: 4px;
          padding: 4px;
          background: #091220;
          border-radius: 8px;
        }

        .timeframes button {
          padding: 8px 10px;
          background: transparent;
          border: 0;
          color: #8997ad;
          border-radius: 6px;
          font-size: 11px;
        }

        .timeframes button.selected {
  background: #292414;
  color: #f5d98f;
  border: 1px solid #d6b56d;
  box-shadow: 0 0 10px #d6b56d22;
}

        .chart-price-row {
          display: flex;
          align-items: end;
          justify-content: space-between;
          margin: 25px 0 15px;
        }

        .chart-price-row small {
          display: block;
          color: #8997ad;
          font-size: 9px;
          margin-bottom: 6px;
        }

        .chart-price-row strong {
  font-size: 29px;
  font-weight: 900;
  color: #f5d98f;
  letter-spacing: 0.5px;
}

       .chart-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px;
  background: #0b0e13;
  border: 1px solid #5c4b27;
  border-radius: 8px;
}
        .toolbar-group {
          display: flex;
          align-items: center;
          gap: 7px;
          color: #a9b6ca;
          font-size: 10px;
        }

        .toolbar-group span {
          color: #75849b;
          font-size: 9px;
          font-weight: 800;
        }

        .toolbar-group button, .toolbar-group select {
  background: #111318;
  border: 1px solid #5c4b27;
  color: #e5c477;
  border-radius: 5px;
  padding: 5px 8px;
  font-size: 10px;
}
.toolbar-group button:hover {
  background: #292414;
  border-color: #d6b56d;
  color: #f5d98f;
}
        .toolbar-group strong { font-size: 10px; }
        .chart-clock {
  position: absolute;
  bottom: 10px;
  left: 10px;
  z-index: 5;
  padding: 5px 9px;
  border-radius: 5px;
  background: rgba(17, 24, 39, 0.9);
  color: #ffffff;
  font-size: 12px;
  font-weight: 700;
  pointer-events: none;
}

        .chart {
        position: relative;
          width: 100%;
          height: 300px;
          margin-top: 15px;
          background: #0b1524;
          border-radius: 9px;
          overflow: hidden;
        }

        .chart svg {
  width: 100%;
  height: 100%;
  overflow: visible;
}

        .chart-loading {
          height: 100%;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-direction: column;
          gap: 15px;
          color: #d6b56d;
          font-size: 11px;
          letter-spacing: 1px;
        }

        .loader {
  width: 25px;
  height: 25px;
  border: 3px solid #3b3220;
  border-top-color: #d6b56d;
  border-radius: 50%;
  animation: spin 1s linear infinite;
}
        @keyframes spin { to { transform: rotate(360deg); } }

        .chart-footer {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          padding: 13px 0 5px;
          color: #8997ad;
          font-size: 10px;
        }

        .chart-footer span:first-child {
          display: flex;
          align-items: center;
          gap: 7px;
        }

        .chart-note, .preview-note {
          margin-top: 12px;
          color: #8d9bb1;
          font-size: 10px;
          line-height: 1.6;
        }

        .error-text, .error-banner { color: #ff8ba8; font-size: 12px; }
        .error-banner { padding: 10px 4%; background: #381b2b; }

        .trade-card { position: sticky; top: 90px; }
        .trade-title { margin-bottom: 22px; }

        .trade-card label, .page-card label {
          display: block;
          color: #a9b6ca;
          font-size: 11px;
          font-weight: 700;
          margin: 17px 0 8px;
        }

        .contract-grid {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 8px;
        }

        .contract, .direction, .quick, .digit {
  border: 1px solid #5c4b27;
  background: #111318;
  color: #d0c5a6;
  border-radius: 8px;
  padding: 12px 8px;
  font-size: 10px;
  font-weight: 800;
  transition: .2s;
}

        .contract.active, .direction.active, .quick.active, .digit.active {
  border-color: #d6b56d;
  background: #292414;
  color: #f5d98f;
  box-shadow: 0 0 12px #d6b56d33;
}
.direction.even,
.direction.over,
.direction.matches {
  background: #123e35;
  border-color: #29c99a;
  color: #54e5b4;
}

.direction.odd,
.direction.under,
.direction.differs {
  background: #421d30;
  border-color: #ed5b84;
  color: #ff83a2;
}
.direction.pending {
  background: #493b12;
  border-color: #f5c542;
  color: #ffe27a;
  box-shadow: 0 0 14px #f5c54266;
}

      .direction-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}

.direction-grid button {
  width: 100%;
  max-width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
        .direction.up.active, .direction.even.active {
          background: #123e35;
          border-color: #29c99a;
          color: #54e5b4;
        }

        .direction.down.active, .direction.odd.active {
          background: #421d30;
          border-color: #ed5b84;
          color: #ff83a2;
        }

        .digit-grid {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 3px;
}

.digit {
  padding: 8px 1px;
  font-size: 10px;
}

        .digit { padding: 8px 1px; font-size: 10px; }

        .trade-card input, .page-card input {
          width: 100%;
          min-width: 0;
          padding: 12px;
          color: white;
          background: #0a1423;
          border: 1px solid #34435a;
          border-radius: 7px;
          outline: none;
        }

        .trade-card input:focus, .page-card input:focus {
          border-color: #a78bfa;
        }

        .amount-input {
          display: flex;
          align-items: center;
          gap: 10px;
          background: #0a1423;
          border: 1px solid #34435a;
          border-radius: 7px;
          padding-left: 12px;
          color: #36dca7;
          font-weight: 900;
        }

        .amount-input input { border: 0; background: transparent; }

        .quick-amounts, .multiplier-row {
          display: grid;
          grid-template-columns: repeat(6, 1fr);
          gap: 6px;
          margin-top: 9px;
        }

        .quick { padding: 9px 3px; font-size: 10px; }

        .advanced-controls {
          padding: 14px;
          margin-top: 17px;
          background: #0a1423;
          border: 1px solid #263448;
          border-radius: 9px;
        }

        .advanced-heading {
          display: flex;
          justify-content: space-between;
          align-items: center;
          font-size: 12px;
        }

        .advanced-heading span {
          color: #c5a0ff;
          font-size: 9px;
          font-weight: 900;
        }

        .two-fields {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 9px;
        }
        .three-fields {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 8px;
        }

        .three-fields input {
          width: 100%;
          min-width: 0;
          box-sizing: border-box;
        }

        .multiplier-row { grid-template-columns: repeat(4, 1fr); }

        .trade-summary {
          margin: 18px 0;
          padding: 13px;
          background: #0a1423;
          border-radius: 8px;
        }

        .trade-summary div {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          padding: 6px 0;
          font-size: 11px;
        }

        .trade-summary span { color: #8997ad; }
        .trade-summary strong { color: #e9edfa; }
        .trade-summary div:last-child strong { color: #39dca8; }

        .trade-submit {
          width: 100%;
          padding: 15px;
          border: 0;
          border-radius: 8px;
          background: linear-gradient(100deg,#8252e8,#5934bc);
          color: white;
          font-weight: 900;
          font-size: 12px;
          letter-spacing: .7px;
        }

        .trade-submit:disabled { opacity: .5; cursor: not-allowed; }

        .trade-message {
          padding: 11px;
          margin-top: 10px;
          background: #1b2b3c;
          border-radius: 7px;
          color: #d5c4ff;
          font-size: 11px;
          text-align: center;
        }

        .disclaimer {
          color: #7f8da3;
          font-size: 10px;
          line-height: 1.6;
          text-align: center;
          margin: 13px 0 0;
        }

        .positions-card, .page-card, .placeholder-card {
          grid-column: 1 / -1;
          width: 100%;
        }

        .trade-row {
          display: grid;
          grid-template-columns: 1fr 1fr auto;
          align-items: center;
          gap: 12px;
          padding: 16px 10px;
          border-bottom: 1px solid #263448;
        }

        .trade-row div {
          display: flex;
          flex-direction: column;
          gap: 5px;
        }

        .trade-row strong { font-size: 12px; }
        .trade-row small { color: #8997ad; font-size: 10px; }
        .trade-row > span { font-size: 9px; font-weight: 900; }
        .pending { color: #e9c66c; }
        .history-title { margin-top: 30px; }

        .empty-state {
          padding: 25px 10px;
          color: #8997ad;
          text-align: center;
          font-size: 12px;
        }

        .wallet-balance-card {
          display: flex;
          flex-direction: column;
          gap: 12px;
          padding: 25px;
          margin: 20px 0;
          background: linear-gradient(135deg,#29204a,#172b43);
          border: 1px solid #5c4692;
          border-radius: 12px;
        }

        .wallet-balance-card small {
          color: #b8a8dc;
          font-size: 10px;
          letter-spacing: 1px;
        }

        .wallet-balance-card strong {
          color: #50e0b0;
          font-size: 32px;
        }

        .wallet-balance-card span {
          color: #c3b5e7;
          font-size: 9px;
        }

        .notice-card {
          padding: 16px;
          margin: 15px 0;
          background: #0a1423;
          border: 1px solid #263448;
          border-radius: 9px;
        }

        .notice-card strong { color: #d9c9ff; font-size: 12px; }
        .notice-card p {
          color: #9ba9bd;
          font-size: 11px;
          line-height: 1.7;
          margin: 8px 0 0;
        }

        .page-card h3 { margin-top: 28px; font-size: 15px; }

        .profile-avatar, .ai-icon {
          width: 70px;
          height: 70px;
          display: grid;
          place-items: center;
          margin: 20px 0;
          border-radius: 50%;
          background: linear-gradient(135deg,#9b5cff,#5433c7);
          color: white;
          font-size: 32px;
          font-weight: 900;
        }

        .settings-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          padding: 18px 5px;
          border-bottom: 1px solid #263448;
        }

        .settings-row div {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .settings-row strong { font-size: 12px; }
        .settings-row small { color: #8997ad; font-size: 10px; }

        .coming-soon {
          padding: 6px 8px;
          border-radius: 5px;
          background: #30254a;
          color: #c8a8ff;
          font-size: 9px;
          font-weight: 900;
          white-space: nowrap;
        }

        .placeholder-card { text-align: center; padding: 55px 20px; }
        .placeholder-card .ai-icon { margin: 0 auto 20px; }
        .placeholder-card p {
          color: #8997ad;
          font-size: 12px;
          line-height: 1.7;
        }

        .placeholder-card .coming-soon {
          display: inline-block;
          margin-top: 12px;
        }

        .menu-overlay {
          position: fixed;
          inset: 0;
          z-index: 29;
          background: #0009;
          border: 0;
        }

        .menu-panel {
          position: fixed;
          z-index: 30;
          top: 0;
          left: 0;
          bottom: 0;
          width: min(310px, 85vw);
          overflow-y: auto;
          padding: 24px 17px;
          background: #111b2b;
          border-right: 1px solid #34435a;
          box-shadow: 15px 0 40px #0006;
        }

        .menu-brand {
          display: flex;
          align-items: center;
          gap: 12px;
          margin-bottom: 30px;
        }

        .menu-brand div { display: flex; flex-direction: column; gap: 5px; }
        .menu-brand strong { letter-spacing: 1.5px; }
        .menu-brand small { color: #8997ad; font-size: 9px; }

        .menu-section {
          margin: 23px 8px 10px;
          color: #77869d;
          font-size: 9px;
          font-weight: 900;
          letter-spacing: 1.4px;
        }

        .menu-panel > button {
          display: flex;
          align-items: center;
          gap: 13px;
          width: 100%;
          padding: 13px 10px;
          margin: 3px 0;
          text-align: left;
          color: #dce5f5;
          background: transparent;
          border: 0;
          border-radius: 7px;
          font-size: 12px;
        }

        .menu-panel > button:hover { background: #222e43; }
        .menu-panel > button span { color: #b18bff; font-size: 18px; }
        .menu-panel > button.logout { color: #ff7e9d; margin-top: 20px; }

        .menu-balance {
          display: flex;
          flex-direction: column;
          gap: 7px;
          padding: 14px;
          background: #0a1423;
          border-radius: 8px;
        }

        .menu-balance small { color: #8997ad; font-size: 9px; }
        .menu-balance strong { color: #3fdfaa; font-size: 19px; }
        .menu-footer {
          padding: 25px 5px 5px;
          color: #718096;
          font-size: 9px;
          letter-spacing: 1px;
        }

        .modal-backdrop {
          position: fixed;
          inset: 0;
          z-index: 50;
          display: grid;
          place-items: center;
          padding: 18px;
          background: #000b;
        }

        .wallet-modal {
          position: relative;
          width: min(420px, 100%);
          padding: 25px;
          background: #111b2b;
          border: 1px solid #46516a;
          border-radius: 14px;
        }

        .wallet-modal h2 { margin-top: 12px; }
        .wallet-modal > p {
          color: #8997ad;
          font-size: 12px;
          line-height: 1.6;
        }

        .modal-close {
          position: absolute;
          top: 12px;
          right: 14px;
          background: transparent;
          border: 0;
          color: white;
          font-size: 25px;
        }

        .modal-amounts {
          grid-template-columns: repeat(2, 1fr);
          margin: 20px 0;
        }

        .bottom-nav { display: none; }

        footer {
          padding: 25px;
          text-align: center;
          color: #66758b;
          font-size: 9px;
          letter-spacing: 1.5px;
        }

        @media (max-width: 900px) {
          .dashboard { grid-template-columns: 1fr; }
          .trade-card { position: static; }
        }

        @media (max-width: 600px) {
          .topbar { height: 62px; padding: 0 13px; }
          .brand { font-size: 15px; gap: 7px; }
          .brand-icon { width: 29px; height: 29px; font-size: 17px; }
          .balance small { font-size: 8px; }
          .balance strong { font-size: 12px; }
          .demo-label { padding: 5px 6px; font-size: 8px; }
          .header-actions { gap: 7px; }

          .market-strip { padding: 12px; gap: 8px; }
          .market-icon { width: 32px; height: 32px; }
          .market-selector select { max-width: 105px; font-size: 12px; }
          .market-price strong { font-size: 13px; }
          .market-status { font-size: 8px; }

          .dashboard {
            width: 100%;
            margin: 4px auto;
            padding: 0 10px;
            gap: 4px;
          }

          .chart-card, .trade-card, .positions-card, .page-card, .placeholder-card {
            padding: 9px;
            border-radius: 11px;
          }
          .three-fields {
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 5px;
          }

          .three-fields label {
            font-size: 8px;
          }

          .three-fields input {
            padding: 7px 3px;
            font-size: 11px;
          }

          .card-heading {
            align-items: flex-start;
            flex-direction: column;
          }

          .timeframes { width: 100%; }
          .timeframes button { flex: 1; }
          .chart { height: 120px; }
          .chart-toolbar { gap: 8px; }
          .toolbar-group { flex-wrap: wrap; }
          .chart-price-row strong { font-size: 22px; }
          .contract, .direction {
  padding: 8px 3px;
  font-size: 9px;
}

.trade-card label {
  margin: 7px 0 4px;
  font-size: 9px;
}
          .trade-row { grid-template-columns: 1fr auto; }
          .trade-row > span { grid-column: 2; }

          .bottom-nav {
  position: fixed;
  z-index: 100;
  bottom: 0;
  left: 0;
  right: 0;
  display: grid;
 grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: center;
  gap: 0;
  padding: 8px 5px calc(8px + env(safe-area-inset-bottom));
  background: #111b2b;
  border-top: 1px solid #34435a;
}

.dashboard {
  padding-bottom: 100px;
}

.nav-item {
  width: 100%;
  min-width: 0;
  white-space: nowrap;
}
          .nav-item {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 4px;
            padding: 5px 2px;
            background: transparent;
            border: 0;
            color: #8492a8;
            font-size: 9px;
          }

          .nav-item span { font-size: 19px; }
          .nav-item.active { color: #bd9aff; }
          footer { padding-bottom: 30px; }
        }
        /* AUREVEX dashboard visual upgrade */
.aurevex {
  background:
    radial-gradient(ellipse at 15% 0%, #251641 0%, transparent 38%),
    radial-gradient(ellipse at 90% 20%, #102b3b 0%, transparent 35%),
    #080d18;
}

.topbar {
  background: rgba(12, 18, 34, .96);
  backdrop-filter: blur(14px);
  border-bottom-color: #49356e;
}

.brand {
  letter-spacing: 2.5px;
}

.brand-icon {
  box-shadow: 0 0 20px #9b5cff66;
}

.chart-card,
.trade-card,
.positions-card,
.page-card,
.placeholder-card {
  background: linear-gradient(145deg, #151f33, #0e1727);
  border: 1px solid #34415d;
  box-shadow: 0 12px 35px #0005;
  transition: border-color .2s, transform .2s;
}

.chart-card:hover,
.trade-card:hover {
  border-color: #7955bd;
}

.chart {
  background:
    linear-gradient(#d6b56d12 1px, transparent 1px),
    linear-gradient(90deg, #d6b56d12 1px, transparent 1px),
    #090b0f;
  background-size: 35px 35px;
  border: 1px solid #5c4b27;
  border-radius: 10px;
}

.contract {
  min-height: 48px;
  font-size: 11px;
  letter-spacing: .4px;
}

.contract.active {
  background: linear-gradient(135deg, #54338c, #302052);
  border-color: #b18bff;
  box-shadow: 0 0 16px #8958e944;
}

.direction {
  min-height: 58px;
  font-size: 13px;
  letter-spacing: 1px;
}

.direction.even.active {
  box-shadow: 0 0 18px #29c99a33;
}

.direction.odd.active {
  box-shadow: 0 0 18px #ed5b8433;
}

.trade-submit {
  min-height: 52px;
  background: linear-gradient(100deg, #d6b56d, #8f6b2e);
  color: #090909;
  border: 1px solid #e5c477;
  border-radius: 9px;
  font-weight: 900;
  letter-spacing: 1px;
  box-shadow: 0 4px 18px #d6b56d22;
  cursor: pointer;
}
 
.trade-submit:hover:not(:disabled) {
  filter: brightness(1.15);
  transform: translateY(-2px);
}

button {
  transition: border-color .2s, background .2s, color .2s;
}

button:focus-visible,
input:focus-visible,
select:focus-visible {
  outline: 2px solid #b18bff;
  outline-offset: 3px;
}

.market-strip {
  background: rgba(14, 23, 38, .92);
}

.wallet-balance-card {
  box-shadow: 0 10px 30px #0004;
}

@media (max-width: 600px) {
  .chart-card,
  .trade-card,
  .positions-card,
  .page-card {
    box-shadow: 0 8px 24px #0005;
  }

  .direction {
    min-height: 55px;
    font-size: 12px;
  }

  .trade-submit {
    min-height: 52px;
  }
}
.even-odd-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  width: 100%;
  min-width: 0;
}

.even-odd-grid button {
  width: 100%;
  min-width: 0;
  min-height: 58px;
  padding: 8px 5px;
  font-size: 15px;
  font-weight: 900;
  letter-spacing: 1px;
  border-radius: 10px;
  box-sizing: border-box;
}
.even-odd-grid .even {
  background: #123d2b;
  border: 1px solid #20c878;
  color: #20e58a;
}

.even-odd-grid .odd {
  background: #481b25;
  border: 1px solid #e0445e;
  color: #ff526b;
}

.even-odd-grid .even.active {
  background: #087a43;
  border-color: #20e58a;
  color: #ffffff;
  box-shadow: 0 0 18px #20e58a55;
}

.even-odd-grid .odd.active {
  background: #b51f3b;
  border-color: #ff526b;
  color: #ffffff;
  box-shadow: 0 0 18px #ff526b55;
}
.even-odd-grid .direction.pending,
.even-odd-grid .direction.even.pending,
.even-odd-grid .direction.odd.pending {
  background: #ffd700 !important;
  border: 2px solid #fff0a3 !important;
  color: #171000 !important;
  box-shadow: 0 0 22px #ffd700aa !important;
}
.direction.auto-stop {
  background: #ffd700 !important;
  border: 2px solid #fff0a3 !important;
  color: #171000 !important;
  box-shadow: 0 0 22px #ffd700aa !important;
}
.direction.selected {
  background: #d6b56d !important;
  border: 2px solid #fff0a3 !important;
  color: #111111 !important;
  box-shadow: 0 0 22px #d6b56d88 !important;
  transform: translateY(-2px);
}
/* MATCHES / DIFFERS */
.direction.matches {
  background: #123d2b;
  border: 1px solid #20c878;
  color: #20e58a;
}

.direction.matches.active {
  background: #087a43;
  border-color: #20e58a;
  color: #ffffff;
  box-shadow: 0 0 18px #20e58a55;
}

.direction.differs {
  background: #481b25;
  border: 1px solid #e0445e;
  color: #ff526b;
}

.direction.differs.active {
  background: #b51f3b;
  border-color: #ff526b;
  color: #ffffff;
  box-shadow: 0 0 18px #ff526b55;
}

/* OVER / UNDER */
.direction.over {
  background: #123d2b;
  border: 1px solid #20c878;
  color: #20e58a;
}

.direction.over.active {
  background: #087a43;
  border-color: #20e58a;
  color: #ffffff;
  box-shadow: 0 0 18px #20e58a55;
}

.direction.under {
  background: #481b25;
  border: 1px solid #e0445e;
  color: #ff526b;
}

.direction.under.active {
  background: #b51f3b;
  border-color: #ff526b;
  color: #ffffff;
  box-shadow: 0 0 18px #ff526b55;
}
/* AUREVEX PREMIUM TRADE SUMMARY */

.trade-summary {
  padding: 20px;
  margin: 22px 0;
  background: linear-gradient(145deg, #192943, #101a2b);
  border: 1px solid #59417e;
  border-radius: 13px;
  box-shadow: 0 8px 25px #0005;
}

.trade-summary div {
  padding: 12px 0;
  border-bottom: 1px solid #ffffff12;
  font-size: 12px;
}

.trade-summary div:last-child {
  border-bottom: none;
  margin-top: 5px;
  padding-top: 16px;
}

.trade-summary div:last-child strong {
  color: #39e5ad;
  font-size: 19px;
}

.trade-summary span {
  color: #9baac1;
}

.trade-summary strong {
  font-weight: 900;
  color: #ffffff;
}
/* AUREVEX SINGLE-SCREEN DASHBOARD */
.dashboard {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, .8fr);
  align-items: start;
  gap: 10px;
  margin: 0px auto;
}

.chart-card {
  grid-column: 1 / -1;
  width: 100%;
  padding: 10px;
}
.trade-card {
  grid-column: 2;
  padding: 10px;
  min-width: 0;
}
.chart-card.trade-card {
  grid-column: 1 / -1;
  width: 100%;
  min-width: 0;
}

.chart {
  height: 420px;
  margin-top: 8px;
  transform: translateY(-2px);
}

.chart-card > section {
  margin: 7px 0 !important;
  padding: 7px !important;
}

.contract {
  min-height: 34px;
  padding: 5px;
}

.trade-card label {
  margin: 5px 0 3px;
}

.direction {
  padding: 8px 4px;
}

.quick-amounts {
  gap: 4px;
}

.advanced-controls {
  padding: 7px;
  margin-top: 7px;
}

@media (max-width: 600px) {
.aurevex {
    height: 100dvh;
    min-height: 0;
    overflow: hidden;
    padding-bottom: 0;
  }
.dashboard {
  width: 100%;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
 padding: 0 6px 70px;
margin: 0 auto;
}

.chart {
  height: 220px;
  margin-top: 2px;
}
  .chart-card,
.trade-card {
  grid-column: 1;
  width: 100%;
  padding: 8px;
  min-width: 0;
}

.chart {
  height: 150px;
  min-height: 140px;
}

  .chart-card > section {
    margin: 5px 0 !important;
    padding: 5px !important;
  }

  .chart-card h2,
  .trade-card h2 {
    font-size: 13px;
  }

  .chart-card .contract {
    font-size: 7px;
    min-height: 28px;
  }

  .trade-card label {
    font-size: 8px;
    margin: 5px 0 3px;
  }

  .trade-card input {
    min-width: 0;
    width: 100%;
    padding: 6px 3px;
    font-size: 10px;
  }

  .quick-amounts button,
  .direction {
    font-size: 8px;
    padding: 7px 2px;
  }

  .three-fields {
    gap: 3px;
  }

  .three-fields input {
    font-size: 9px;
    padding: 5px 2px;
  }

  .preview-note {
    font-size: 7px;
  }
}
/* AUREVEX MOBILE FIXED LAYOUT */
@media (max-width: 600px) {
  :global(html),
  :global(body) {
    height: auto;
    min-height: 100%;
    overflow-x: hidden;
    overflow-y: auto;
  }

 .aurevex {
    height: auto;
    min-height: 100dvh;
    overflow: visible;
    display: block;
    padding-bottom: 85px;
}

.chart-card.trade-card {
    min-height: auto;
    height: auto;
    max-height: none;
    overflow: visible;
}

  .chart-card.trade-card {
    min-height: 0;
   height: 100%;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
}
/* COMPACT OVER / UNDER SECTION */
.direction-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  width: 100%;
  margin: 4px 0;
}

.direction-grid button {
  min-height: 38px !important;
  height: 38px !important;
  padding: 4px 6px !important;
  font-size: 12px !important;
  border-radius: 6px !important;
}

.direction-grid button small {
  display: block;
  font-size: 9px !important;
  margin-top: 2px;
}

.trade-card label {
  display: block;
  margin: 4px 0 3px !important;
  font-size: 10px !important;
}

.trade-card input {
  min-height: 32px !important;
  height: 32px !important;
  padding: 4px 8px !important;
  font-size: 12px !important;
}

.trade-card .direction-grid + label {
  margin-top: 4px !important;
}
/* OVER UNDER COMPACT SETTINGS */
.over-under-panel {
  display: flex;
  flex-direction: column;
  gap: 5px;
  width: 100%;
}

.ou-settings-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 7px;
}

.ou-settings-grid input,
.ou-settings-grid select {
  width: 100%;
  height: 32px;
  min-height: 32px;
  box-sizing: border-box;
  font-size: 11px;
  padding: 4px 6px;
}

.ou-payout {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  padding: 5px 7px;
  background: #111827;
  border-radius: 5px;
}

.ou-results label {
  font-size: 9px;
}

.ou-results-row {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}

.ou-results-row span {
  font-size: 9px;
  padding: 4px 7px;
  border-radius: 4px;
  background: #1b2637;
}

.ou-won {
  color: #34d399;
}

.ou-lost {
  color: #fb7185;
}
/* AUREVEX FULL MOBILE RESPONSIVE MODE */
@media (max-width: 600px) {
  * {
    box-sizing: border-box;
  }

  html,
  body {
    width: 100%;
    max-width: 100%;
    overflow-x: hidden;
  }

 .aurevex {
  width: 100%;
  max-width: 100%;
  height: 100dvh;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding-bottom: 0;
}

  .topbar,
  .market-strip {
    width: 100%;
    max-width: 100%;
  }

  .dashboard {
  flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    width: 100%;
    max-width: 100%;
    margin: 0 auto;
    padding: 0 8px 90px;
    gap: 10px;
  }

  .chart-card,
  .trade-card,
  .positions-card,
  .page-card,
  .placeholder-card {
    grid-column: 1;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    padding: 9px;
  }
.chart-content-scroll {
  width: 100%;
  max-height: 68dvh;
  overflow-y: auto;
  overflow-x: hidden;
  touch-action: pan-y;
overscroll-behavior-x: none;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  scrollbar-width: none;
}

.chart-content-scroll::-webkit-scrollbar {
  display: none;
}
  .chart {
    position: relative;
    width: 100%;
    height: clamp(180px, 55vw, 280px);
    min-height: 180px;
    max-height: 280px;
    overflow: hidden;
  }

  .chart svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .chart-toolbar,
  .card-heading,
  .chart-price-row {
    width: 100%;
    min-width: 0;
    flex-wrap: wrap;
    gap: 8px;
  }

  .trade-card {
    position: static;
  }

  input,
  select,
  button {
    max-width: 100%;
  }

  .bottom-nav {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    width: 100%;
    padding-bottom: calc(8px + env(safe-area-inset-bottom));
  }
}
.aurevex .trade-card .amount-input input {
  font-size: 16px !important;
  -webkit-text-size-adjust: 100%;
}
/* LOCK PAGE — SCROLL DASHBOARD CONTENT ONLY */
@media (max-width: 600px) {
  html,
  body {
    width: 100%;
    height: 100%;
    min-height: 0;
    overflow: hidden !important;
  }

  .aurevex {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100dvh;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding-bottom: 0;
  }

  .topbar {
    position: relative;
    top: auto;
    flex: 0 0 72px;
    height: 72px;
    z-index: 100;
  }

  .dashboard {
    flex: 1 1 auto;
    min-height: 0;
    height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
  }
}
/* RESPONSIVE CHART — FIT BETWEEN HEADER AND FOOTER */
@media (max-width: 600px) {
  .dashboard:has(.chart-card.trade-card) {
  margin-top: -38px;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 0 6px calc(68px + env(safe-area-inset-bottom));
    overflow-y: hidden;
    overflow-x: hidden;
  }

  .chart-card.trade-card {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    overflow: hidden;
    padding: 7px;
  }

  .chart-content-scroll {
    flex: 1 1 auto;
    min-height: 0;
    height: 100%;
    max-height: none;
    overflow-y: auto;
    overflow-x: hidden;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
  }

  .chart {
    height: clamp(130px, 24dvh, 250px);
    min-height: 130px;
    max-height: 250px;
  }
}
/* AUTO CONTROL COLORS */
.auto-controls .target-profit-control label,
.auto-controls .target-profit-control input {
  color: #22c55e;
}

.auto-controls .stop-loss-control label,
.auto-controls .stop-loss-control input {
  color: #ef4444;
}

.auto-controls .multiplier-control label,
.auto-controls .multiplier-control input {
  color: #facc15;
}
/* AUREVEX LIGHT THEME */
:global(html[data-theme="light"]) body {
  background: #f1f5f9 !important;
  color: #172033 !important;
}

:global(html[data-theme="light"]) .aurevex {
  background: #f1f5f9 !important;
  color: #172033 !important;
}

:global(html[data-theme="light"]) .topbar,
:global(html[data-theme="light"]) .market-strip {
  background: #ffffff !important;
  border-color: #dbe3ee !important;
}

:global(html[data-theme="light"]) .chart-card,
:global(html[data-theme="light"]) .trade-card,
:global(html[data-theme="light"]) .positions-card,
:global(html[data-theme="light"]) .page-card,
:global(html[data-theme="light"]) .placeholder-card {
  background: #ffffff !important;
  border: 1px solid #dbe3ee !important;
  box-shadow: 0 5px 18px #17203312 !important;
  color: #172033 !important;
}

:global(html[data-theme="light"]) .chart {
  background-color: #f8fafc !important;
  border-color: #cbd5e1 !important;
}

:global(html[data-theme="light"]) .aurevex h1,
:global(html[data-theme="light"]) .aurevex h2,
:global(html[data-theme="light"]) .aurevex h3,
:global(html[data-theme="light"]) .aurevex strong,
:global(html[data-theme="light"]) .aurevex label,
:global(html[data-theme="light"]) .aurevex p {
  color: #172033;
}

:global(html[data-theme="light"]) .aurevex input,
:global(html[data-theme="light"]) .aurevex select {
  background: #f8fafc !important;
  color: #172033 !important;
  border-color: #cbd5e1 !important;
}

:global(html[data-theme="light"]) .bottom-nav {
  background: #ffffff !important;
  border-top: 1px solid #dbe3ee !important;
  grid-template-columns: repeat(5, minmax(0, 1fr)) !important;
}

:global(html[data-theme="light"]) .nav-item {
  color: #64748b !important;
}

:global(html[data-theme="light"]) .nav-item.active {
  color: #7041c5 !important;
}
/* =========================================
   AUREVEX PREMIUM LIGHT THEME
   ========================================= */

:global(html[data-theme="light"]) body,
:global(html[data-theme="light"]) .aurevex {
  background: #f3f6fb !important;
  color: #17243a !important;
}

/* Main surfaces */
:global(html[data-theme="light"]) .topbar,
:global(html[data-theme="light"]) .market-strip,
:global(html[data-theme="light"]) .chart-card,
:global(html[data-theme="light"]) .trade-card,
:global(html[data-theme="light"]) .positions-card,
:global(html[data-theme="light"]) .page-card,
:global(html[data-theme="light"]) .placeholder-card,
:global(html[data-theme="light"]) .panel,
:global(html[data-theme="light"]) .history-card,
:global(html[data-theme="light"]) .market-card,
:global(html[data-theme="light"]) .wallet-balance-card,
:global(html[data-theme="light"]) .notice-card {
  background: #ffffff !important;
  color: #17243a !important;
  border: 1px solid #dce4ef !important;
  box-shadow: 0 4px 16px rgba(25, 45, 75, 0.06) !important;
}

/* Main text */
:global(html[data-theme="light"]) .aurevex h1,
:global(html[data-theme="light"]) .aurevex h2,
:global(html[data-theme="light"]) .aurevex h3,
:global(html[data-theme="light"]) .aurevex h4,
:global(html[data-theme="light"]) .aurevex strong,
:global(html[data-theme="light"]) .aurevex label,
:global(html[data-theme="light"]) .aurevex p,
:global(html[data-theme="light"]) .aurevex td,
:global(html[data-theme="light"]) .aurevex th {
  color: #17243a !important;
}

/* Secondary text */
:global(html[data-theme="light"]) .muted,
:global(html[data-theme="light"]) .nav-label,
:global(html[data-theme="light"]) .stat-label,
:global(html[data-theme="light"]) .field-label,
:global(html[data-theme="light"]) .aurevex small,
:global(html[data-theme="light"]) .aurevex .chart-info {
  color: #64748b !important;
}

/* Form controls */
:global(html[data-theme="light"]) .aurevex input,
:global(html[data-theme="light"]) .aurevex select,
:global(html[data-theme="light"]) .aurevex textarea {
  background: #f8fafd !important;
  color: #17243a !important;
  border: 1px solid #cbd5e1 !important;
  box-shadow: none !important;
}

:global(html[data-theme="light"]) .aurevex input::placeholder,
:global(html[data-theme="light"]) .aurevex textarea::placeholder {
  color: #94a3b8 !important;
  opacity: 1 !important;
}

/* Buttons */
:global(html[data-theme="light"]) .primary-button,
:global(html[data-theme="light"]) .trade-submit,
:global(html[data-theme="light"]) .trade-button {
  background: #263b63 !important;
  color: #ffffff !important;
  border: 1px solid #263b63 !important;
}

:global(html[data-theme="light"]) .secondary-button {
  background: #edf2f8 !important;
  color: #263b63 !important;
  border: 1px solid #d5dfeb !important;
}

:global(html[data-theme="light"]) .buy-button {
  background: #dcfce7 !important;
  color: #166534 !important;
  border: 1px solid #86efac !important;
}

:global(html[data-theme="light"]) .sell-button {
  background: #fee2e2 !important;
  color: #991b1b !important;
  border: 1px solid #fecaca !important;
}

/* Tables and history */
:global(html[data-theme="light"]) .history-row,
:global(html[data-theme="light"]) .trade-row {
  background: #ffffff !important;
  color: #17243a !important;
  border-bottom: 1px solid #e5eaf2 !important;
}

:global(html[data-theme="light"]) .history-row:nth-child(even),
:global(html[data-theme="light"]) .trade-row:nth-child(even) {
  background: #f8fafd !important;
}

/* Chart surfaces */
:global(html[data-theme="light"]) .chart,
:global(html[data-theme="light"]) .market-chart,
:global(html[data-theme="light"]) .chart-placeholder {
  background: #f8fafd !important;
  border-color: #d5dfeb !important;
}

:global(html[data-theme="light"]) .chart-price,
:global(html[data-theme="light"]) .market-price {
  color: #17243a !important;
}

/* Navigation */
:global(html[data-theme="light"]) .bottom-nav {
  background: #ffffff !important;
  border-top: 1px solid #dce4ef !important;
  box-shadow: 0 -4px 16px rgba(25, 45, 75, 0.05) !important;
}

:global(html[data-theme="light"]) .nav-item {
  color: #64748b !important;
}

:global(html[data-theme="light"]) .nav-item.active {
  color: #5b43b5 !important;
  font-weight: 700 !important;
}

/* Gold highlights */
:global(html[data-theme="light"]) .gold,
:global(html[data-theme="light"]) .eyebrow {
  color: #956515 !important;
}

/* Keep profit and loss colours clear */
:global(html[data-theme="light"]) .green,
:global(html[data-theme="light"]) .won {
  color: #15803d !important;
}

:global(html[data-theme="light"]) .red,
:global(html[data-theme="light"]) .lost {
  color: #b91c1c !important;
}

/* LIGHT THEME VISIBILITY FIXES: override dark inline text and surfaces */
:global(html[data-theme="light"]) .aurevex [style*="color: #ffffff"]:not(button):not(button *):not([role="alert"]):not([role="alert"] *),
:global(html[data-theme="light"]) .aurevex [style*="color: #e5edf8"],
:global(html[data-theme="light"]) .aurevex [style*="color: #9aa9bd"],
:global(html[data-theme="light"]) .aurevex [style*="color: #8795a9"],
:global(html[data-theme="light"]) .aurevex [style*="color: #94a3b8"] {
  color: #26364d !important;
}

:global(html[data-theme="light"]) .aurevex .menu-panel,
:global(html[data-theme="light"]) .aurevex .wallet-modal,
:global(html[data-theme="light"]) .aurevex .settings-row,
:global(html[data-theme="light"]) .aurevex .stat-card,
:global(html[data-theme="light"]) .aurevex .trade-row,
:global(html[data-theme="light"]) .aurevex .history-card,
:global(html[data-theme="light"]) .aurevex .market-card,
:global(html[data-theme="light"]) .aurevex .modal-content,
:global(html[data-theme="light"]) .aurevex .menu-section {
  background: #ffffff !important;
  color: #17243a !important;
  border-color: #dce4ef !important;
}

:global(html[data-theme="light"]) .aurevex [style*="background: #172438"] {
  background: #f8fafd !important;
  color: #17243a !important;
  border-color: #dce4ef !important;
}

:global(html[data-theme="light"]) .aurevex .multiplier-control label,
:global(html[data-theme="light"]) .aurevex .multiplier-control input,
:global(html[data-theme="light"]) .aurevex label[style*="color: #facc15"] {
  color: #8a5a00 !important;
}

:global(html[data-theme="light"]) .aurevex .error-banner,
:global(html[data-theme="light"]) .aurevex .error-text {
  color: #b42318 !important;
  background: #fff1f0 !important;
  border-color: #f3b4ae !important;
}

/* Improve separators */
:global(html[data-theme="light"]) .aurevex hr {
  border-color: #e2e8f0 !important;
}
      `}</style>
    </main>
  );
}
