import { sleep } from "workflow";

type TradeMode = "DEMO" | "SIMULATED_REAL" | "REAL";

type MonitorResult = {
  active: boolean;
  status?: string;
};

async function checkTrade(
  tradeId: string,
  mode: TradeMode
): Promise<MonitorResult> {
  "use step";

  const baseUrl = process.env.AUREVEX_INTERNAL_BASE_URL;
  const secret = process.env.AUREVEX_TRADE_MONITOR_SECRET;

  if (!baseUrl || !secret) {
    throw new Error("Trade monitor environment is not configured.");
  }

  const response = await fetch(
    `${baseUrl.replace(/\/$/, "")}/api/internal/trade-monitor`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`
      },
      body: JSON.stringify({ tradeId, mode }),
      cache: "no-store"
    }
  );

  if (!response.ok) {
    throw new Error(
      `Trade monitor failed with HTTP ${response.status}.`
    );
  }

  const result = await response.json();

  if (typeof result.active !== "boolean") {
    throw new Error("Invalid trade monitor response.");
  }

  return result;
}

export async function monitorTrade(
  tradeId: string,
  mode: TradeMode
) {
  "use workflow";

  if (!tradeId) {
    throw new Error("A trade ID is required.");
  }

  while (true) {
    const result = await checkTrade(tradeId, mode);

    if (!result.active) {
      return {
        tradeId,
        status: result.status ?? "CLOSED"
      };
    }

    await sleep("1s");
  }
}
