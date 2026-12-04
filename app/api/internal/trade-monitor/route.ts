import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { calculateBinaryExposure, calculateBinaryPayout } from "@/lib/binary-trading";
import {
  getAssetDecimals,
  getSimulatedPrice,
  getTradeCashOutQuote
} from "@/lib/market-data";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
function authorized(request: NextRequest) {
  const supplied = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");

  if (!supplied) return false;

  const secrets = [
    process.env.AUREVEX_RAILWAY_MONITOR_SECRET,
    process.env.AUREVEX_TRADE_MONITOR_SECRET
  ].filter(
    (secret): secret is string =>
      typeof secret === "string" && secret.length > 0
  );

  return secrets.some((secret) => {
    const expectedBuffer = Buffer.from(secret);
    const suppliedBuffer = Buffer.from(supplied);

    return (
      expectedBuffer.length === suppliedBuffer.length &&
      timingSafeEqual(expectedBuffer, suppliedBuffer)
    );
  });
}
function getPriceDigit(asset: string, price: number) {
  return Number(
    price.toFixed(getAssetDecimals(asset))
      .replace(".", "")
      .slice(-1)
  );
}

async function postInternal(
  origin: string,
  path: string,
  secret: string,
  body: Record<string, string>
) {
  const response = await fetch(new URL(path, origin), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret}`
    },
    body: JSON.stringify(body),
    cache: "no-store"
  });
  const payload = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, payload };
}

async function monitorRealTrade(request: NextRequest, tradeId: string) {
  const current = await db.query(
    `SELECT status, close_reason, asset
     FROM public.real_trades
     WHERE id = $1
     LIMIT 1`,
    [tradeId]
  );
  const trade = current.rows[0];

  if (!trade || trade.status !== "OPEN") {
    return NextResponse.json({
      active: false,
      status: trade?.close_reason || trade?.status || "CLOSED"
    });
  }

  const creatorSecret = process.env.AUREVEX_ROUND_CREATOR_SECRET;
  const settlementSecret = process.env.AUREVEX_ROUND_SETTLEMENT_SECRET;
  if (!creatorSecret || !settlementSecret) {
    throw new Error("REAL trade round automation is not configured.");
  }

  const origin = request.nextUrl.origin;
  let active = await db.query(
    `SELECT id
     FROM public.market_rounds
     WHERE asset = $1
       AND status = 'ACTIVE'
     ORDER BY starts_at DESC
     LIMIT 1`,
    [trade.asset]
  );

  if (!active.rows[0]) {
    const created = await postInternal(
      origin,
      "/api/internal/rounds/create",
      creatorSecret,
      { asset: trade.asset }
    );
    if (!created.ok && created.status !== 409) {
      throw new Error("Could not create the next REAL market round.");
    }
    active = await db.query(
      `SELECT id
       FROM public.market_rounds
       WHERE asset = $1
         AND status = 'ACTIVE'
       ORDER BY starts_at DESC
       LIMIT 1`,
      [trade.asset]
    );
  }

  const roundId = active.rows[0]?.id;
  if (!roundId) {
    return NextResponse.json({ active: true, status: "OPEN" });
  }

  const advanced = await postInternal(
    origin,
    "/api/internal/rounds/advance",
    settlementSecret,
    { roundId: String(roundId) }
  );

  if (!advanced.ok) {
    throw new Error("Could not advance the REAL market round.");
  }

  const advancement = advanced.payload as {
    settled?: boolean;
    alreadySettled?: boolean;
  };

  if (advancement.settled || advancement.alreadySettled) {
    const created = await postInternal(
      origin,
      "/api/internal/rounds/create",
      creatorSecret,
      { asset: trade.asset }
    );
    if (!created.ok && created.status !== 409) {
      throw new Error("Could not prepare the next REAL market round.");
    }
  }

  const latest = await db.query(
    `SELECT status, close_reason
     FROM public.real_trades
     WHERE id = $1
     LIMIT 1`,
    [tradeId]
  );
  const latestTrade = latest.rows[0];

  return NextResponse.json({
    active: latestTrade?.status === "OPEN",
    status: latestTrade?.close_reason || latestTrade?.status || "CLOSED"
  });
}
export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }
  let body: { tradeId?: string; mode?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request." },
      { status: 400 }
    );
  }
  const tradeId = String(body.tradeId || "").trim();
  if (
    !tradeId ||
    !["DEMO", "REAL"].includes(body.mode ?? "") ||
    !/^[0-9a-f-]{36}$/i.test(tradeId)
  ) {
    return NextResponse.json(
      { error: "Invalid trade monitor request." },
      { status: 400 }
    );
  }
  if (body.mode === "REAL") {
    try {
      return await monitorRealTrade(request, tradeId);
    } catch (error) {
      console.error("REAL trade monitor error:", error);
      return NextResponse.json(
        { error: "REAL trade monitoring failed." },
        { status: 500 }
      );
    }
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT id, user_id, asset, amount, risk_multiplier, expiry_seconds,
              created_at, contract_type, contract_prediction,
              direction, entry_price, entry_digit, selected_digit,
              auto_mode, stop_loss, profit_target
       FROM demo_trades
       WHERE id = $1
         AND status = 'PENDING'
       FOR UPDATE`,
      [tradeId]
    );
    const trade = result.rows[0];
    if (!trade) {
      await client.query("COMMIT");
      return NextResponse.json({
        active: false,
        status: "CLOSED"
      });
    }
    const now = Date.now();
    const createdAt = new Date(trade.created_at).getTime();
    const expirySeconds = Number(trade.expiry_seconds);
    if (
      !Number.isFinite(createdAt) ||
      !Number.isFinite(expirySeconds) ||
      expirySeconds <= 0
    ) {
      throw new Error("Invalid trade timing data.");
    }
    const elapsedSeconds = (now - createdAt) / 1000;
    const remainingSeconds = Math.max(0, expirySeconds - elapsedSeconds);
    const currentPrice = getSimulatedPrice(
      trade.asset,
      now
    );
    const currentDigit = getPriceDigit(
      trade.asset,
      currentPrice
    );
    const prediction =
      trade.contract_prediction || trade.direction;
    let winningNow = false;
    switch (trade.contract_type) {
      case "DIRECTIONAL": {
        const entry = Number(trade.entry_price);
        winningNow =
          prediction === "CALL"
            ? currentPrice > entry
            : prediction === "PUT"
              ? currentPrice < entry
              : false;
        break;
      }
      case "EVEN_ODD":
        winningNow =
          prediction === "EVEN"
            ? currentDigit % 2 === 0
            : prediction === "ODD"
              ? currentDigit % 2 !== 0
              : false;
        break;
      case "OVER_UNDER":
        winningNow =
          trade.selected_digit !== null &&
          (prediction === "OVER"
            ? currentDigit > Number(trade.selected_digit)
            : prediction === "UNDER"
              ? currentDigit < Number(trade.selected_digit)
              : false);
        break;
      case "MATCHES_DIFFERS":
        winningNow =
          trade.entry_digit !== null &&
          (prediction === "MATCHES"
            ? currentDigit === Number(trade.entry_digit)
            : prediction === "DIFFERS"
              ? currentDigit !== Number(trade.entry_digit)
              : false);
        break;
      default:
        throw new Error("Unsupported contract type.");
    }
    const quote = getTradeCashOutQuote({
      stake: calculateBinaryExposure(Number(trade.amount), Number(trade.risk_multiplier ?? 1)),
      contractType: trade.contract_type,
      direction: prediction,
      asset: trade.asset,
      entryPrice: Number(trade.entry_price),
      currentPrice,
      winningNow,
      entryDigit:
         trade.contract_type === "OVER_UNDER"
           ? (trade.selected_digit == null ? null : Number(trade.selected_digit))
           : (trade.entry_digit == null ? null : Number(trade.entry_digit)),
      currentDigit,
      remainingSeconds
    });
    const stake = calculateBinaryExposure(Number(trade.amount), Number(trade.risk_multiplier ?? 1));
    const finalCashOutAmount =
      remainingSeconds <= 0 || trade.contract_type === "EVEN_ODD"
        ? calculateBinaryPayout(stake, winningNow)
        : quote.cashOutAmount;
    const finalNetResult = Number(
      (finalCashOutAmount - stake).toFixed(2)
    );
    const expiryReached = elapsedSeconds >= expirySeconds;
    const autoMode = trade.auto_mode === true;
    const stopLoss = Number(trade.stop_loss);
    const profitTarget = Number(trade.profit_target);

    if (
      autoMode &&
      (
        !Number.isFinite(stopLoss) ||
        stopLoss <= 0 ||
        !Number.isFinite(profitTarget) ||
        profitTarget <= 0
      )
    ) {
      throw new Error("Invalid AUTO trade limits.");
    }

    // AUTO limits are evaluated against the current net cash-out result on
    // every monitor cycle, independently of dashboard/API traffic.
    const stopReached =
      autoMode && finalNetResult <= -stopLoss;
    const targetReached =
      autoMode && finalNetResult >= profitTarget;
    if (!expiryReached && !stopReached && !targetReached) {
      await client.query("COMMIT");
      return NextResponse.json({ active: true });
    }
    const closeReason = stopReached
      ? "STOP_LOSS"
      : targetReached
        ? "PROFIT_TARGET"
        : "EXPIRY";
    const updated = await client.query(
      `UPDATE demo_trades
       SET status = CASE
           WHEN $2::numeric >= 0 THEN 'WON'
           ELSE 'LOST'
           END,
           simulated_result = $2,
           expiry_price = $3,
           expiry_digit = $4,
           settled_at = NOW()
       WHERE id = $1
         AND status = 'PENDING'
       RETURNING id`,
      [
        trade.id,
        finalNetResult.toFixed(2),
        currentPrice,
        currentDigit
      ]
    );
    if (updated.rowCount !== 1) {
      throw new Error("Trade settlement was not confirmed.");
    }
    const credit = finalCashOutAmount.toFixed(2);
    const wallet = await client.query(
      `UPDATE demo_wallets
       SET virtual_balance = virtual_balance + $2,
           updated_at = NOW()
       WHERE user_id = $1
       RETURNING virtual_balance`,
      [trade.user_id, credit]
    );
    if (!wallet.rows[0]) {
      throw new Error("Demo wallet not found.");
    }
    await client.query(
      `INSERT INTO demo_transactions
       (user_id, wallet_type, transaction_type, amount, note)
       VALUES ($1, 'MAIN', 'DEMO_CREDIT', $2, $3)`,
      [
        trade.user_id,
        credit,
        `Demo trade closed - ${closeReason}`
      ]
    );
    await client.query("COMMIT");
    return NextResponse.json({
      active: false,
      status: closeReason,
      result: finalNetResult,
      cashOutAmount: Number(credit)
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Internal trade monitor error:", error);
    return NextResponse.json(
      { error: "Trade monitoring failed." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
