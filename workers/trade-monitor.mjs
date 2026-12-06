const baseUrl = process.env.AUREVEX_INTERNAL_BASE_URL;
const secret = process.env.AUREVEX_RAILWAY_MONITOR_SECRET;
const configuredPollInterval = Number(
  process.env.AUREVEX_MONITOR_POLL_MS || 2000
);
const configuredConcurrency = Number(
  process.env.AUREVEX_MONITOR_CONCURRENCY || 12
);
const pollIntervalMs =
  Number.isFinite(configuredPollInterval) && configuredPollInterval > 0
    ? Math.max(2000, configuredPollInterval)
    : 2000;
const concurrency =
  Number.isInteger(configuredConcurrency) && configuredConcurrency > 0
    ? Math.min(32, configuredConcurrency)
    : 12;

if (!baseUrl || !secret) {
  throw new Error(
    "AUREVEX_INTERNAL_BASE_URL and AUREVEX_RAILWAY_MONITOR_SECRET are required."
  );
}

const parsedBaseUrl = new URL(baseUrl);
if (parsedBaseUrl.protocol !== "https:") {
  throw new Error("AUREVEX_INTERNAL_BASE_URL must use HTTPS.");
}

const headers = {
  Authorization: `Bearer ${secret}`,
  "Content-Type": "application/json"
};

let stopping = false;
let cycleCount = 0;
let lastReferralSettlementDate = "";
let lastReferralSettlementAttemptAt = 0;

process.on("SIGINT", () => {
  stopping = true;
});
process.on("SIGTERM", () => {
  stopping = true;
});

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request(path, options = {}) {
  const response = await fetch(new URL(path, baseUrl), {
    ...options,
    headers: {
      ...headers,
      ...(options.headers || {})
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000)
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(`Monitor endpoint returned HTTP ${response.status}.`);
  }

  return payload;
}

function nairobiDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return \`\${values.year}-\${values.month}-\${values.day}\`;
}

function previousNairobiDate() {
  const today = nairobiDate().split("-").map(Number);
  return nairobiDate(new Date(Date.UTC(today[0], today[1] - 1, today[2] - 1, 12)));
}

async function monitorTrade(tradeId, mode) {
  const result = await request("/api/internal/trade-monitor", {
    method: "POST",
    body: JSON.stringify({ tradeId, mode })
  });

  if (typeof result.active !== "boolean") {
    throw new Error("Monitor endpoint returned an invalid response.");
  }

  return !result.active;
}

async function runTasks(tasks) {
  let nextIndex = 0;
  let settled = 0;
  let failed = 0;

  async function runWorker() {
    while (!stopping) {
      const index = nextIndex++;
      if (index >= tasks.length) return;

      const task = tasks[index];

      try {
        if (await monitorTrade(task.tradeId, task.mode)) {
          settled += 1;
        }
      } catch (error) {
        failed += 1;
        console.error(
          `Trade monitor request failed (${task.mode}):`,
          error instanceof Error ? error.message : "Unknown error"
        );
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, tasks.length) },
    () => runWorker()
  );

  await Promise.all(workers);
  return { settled, failed };
}

console.info("AUREVEX trade monitor worker starting.");

while (!stopping) {
  const cycleStartedAt = Date.now();

  const todayInNairobi = nairobiDate();
  if (
    todayInNairobi !== lastReferralSettlementDate &&
    Date.now() - lastReferralSettlementAttemptAt >= 15 * 60 * 1000
  ) {
    lastReferralSettlementAttemptAt = Date.now();
    try {
      const earningDate = previousNairobiDate();
      const result = await request("/api/internal/referrals/settle", {
        method: "POST",
        body: JSON.stringify({ earningDate })
      });
      lastReferralSettlementDate = todayInNairobi;
      console.info(JSON.stringify({
        event: "daily_referral_commissions",
        earningDate,
        commissionsCreated: Number(result.commissionsCreated || 0)
      }));
    } catch (error) {
      console.error(
        "Daily referral commission processing failed:",
        error instanceof Error ? error.message : "Unknown error"
      );
    }
  }

  try {
    const queue = await request("/api/internal/trade-monitor/queue");

    if (
      !Array.isArray(queue.demoTradeIds) ||
      !Array.isArray(queue.realTradeIds)
    ) {
      throw new Error("Trade monitor queue returned an invalid payload.");
    }

    const tasks = [
      ...queue.demoTradeIds.map((tradeId) => ({
        tradeId: String(tradeId),
        mode: "DEMO"
      })),
      ...queue.realTradeIds.map((tradeId) => ({
        tradeId: String(tradeId),
        mode: "REAL"
      }))
    ];

    const result = await runTasks(tasks);
    cycleCount += 1;

    if (tasks.length > 0 || cycleCount % 60 === 0) {
      console.info(
        JSON.stringify({
          event: "monitor_cycle",
          checked: tasks.length,
          settled: result.settled,
          failed: result.failed,
          durationMs: Date.now() - cycleStartedAt
        })
      );
    }
  } catch (error) {
    console.error(
      "Trade monitor cycle failed:",
      error instanceof Error ? error.message : "Unknown error"
    );
  }

  const elapsed = Date.now() - cycleStartedAt;
  if (!stopping && elapsed < pollIntervalMs) {
    await wait(pollIntervalMs - elapsed);
  }
}

console.info("AUREVEX trade monitor worker stopped.");
