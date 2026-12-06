import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { calculateBinaryExposure, calculateBinaryPayout, calculateBinarySessionNetResult } from "@/lib/binary-trading";
import {
  getAssetDecimals,
  getSimulatedPrice
} from "@/lib/market-data";
import { getDueTradeSettlementCount } from "@/lib/market-animation";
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
      `SELECT id, user_id, asset, amount, risk_multiplier,
              contract_type, contract_prediction,
              direction, entry_price, entry_digit AS selected_digit,
              auto_mode, stop_loss, profit_target, created_at,
              simulated_result, processed_movement_count, last_processed_at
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

    // Do not backfill unprocessed legacy Demo records from weeks ago.
    // They remain untouched until the user manually cashes them out.
    if (
      !trade.last_processed_at &&
      new Date(trade.created_at).getTime() < Date.now() - 15 * 60 * 1000
    ) {
      await client.query("COMMIT");
      return NextResponse.json({
        active: true,
        status: "LEGACY_UNPROCESSED",
        result: Number(trade.simulated_result ?? 0),
        processedMovementCount: Number(trade.processed_movement_count ?? 0),
        catchingUp: false
      });
    }

    const now = Date.now();
    const createdAt = new Date(trade.created_at).getTime();
    const lastProcessedAt = trade.last_processed_at
      ? new Date(trade.last_processed_at).getTime()
      : createdAt;
    let nextTick = lastProcessedAt + 2000;
    const dueSettlementCount = getDueTradeSettlementCount(
      new Date(createdAt),
      new Date(now),
      2
    );
    const dueTick = createdAt + dueSettlementCount * 2000;
    let sessionNet = Number(trade.simulated_result ?? 0);
    let processedCount = Number(trade.processed_movement_count ?? 0);
    const exposure = calculateBinaryExposure(Number(trade.amount), Number(trade.risk_multiplier ?? 1));
    if (!Number.isFinite(exposure) || exposure <= 0) throw new Error("Invalid Demo movement stake.");

    const walletResult = await client.query("SELECT virtual_balance FROM demo_wallets WHERE user_id = $1 FOR UPDATE", [trade.user_id]);
    if (!walletResult.rows[0]) throw new Error("Demo wallet not found.");
    let walletBalance = Number(walletResult.rows[0].virtual_balance);

    const autoMode = trade.auto_mode === true;
    const stopLoss = Number(trade.stop_loss);
    const profitTarget = Number(trade.profit_target);
    if (autoMode && (!Number.isFinite(stopLoss) || stopLoss <= 0 || !Number.isFinite(profitTarget) || profitTarget <= 0)) throw new Error("Invalid AUTO trade limits.");

    let closeReason: string | null = null;
    let closePrice: number | null = null;
    let closeDigit: number | null = null;
    let lastSettlementOutcome: "WIN" | "LOSS" | null = null;
    let lastSettlementDigit: number | null = null;
    let lastSettlementIndex = Number(trade.processed_movement_count ?? 0);
    let processedThisCall = 0;

    while (nextTick <= dueTick && processedThisCall < 120) {
      const movementPrice = getSimulatedPrice(trade.asset, nextTick);
      const movementDigit = getPriceDigit(trade.asset, movementPrice);
      const prediction = trade.contract_prediction || trade.direction;
      let winning = false;
      switch (trade.contract_type) {
        case "DIRECTIONAL": {
          const entry = Number(trade.entry_price);
          winning = prediction === "CALL" ? movementPrice > entry : prediction === "PUT" ? movementPrice < entry : false;
          break;
        }
        case "EVEN_ODD":
          winning = prediction === "EVEN" ? movementDigit % 2 === 0 : prediction === "ODD" ? movementDigit % 2 !== 0 : false;
          break;
        case "OVER_UNDER":
          winning = trade.selected_digit !== null && (prediction === "OVER" ? movementDigit > Number(trade.selected_digit) : prediction === "UNDER" ? movementDigit < Number(trade.selected_digit) : false);
          break;
        case "MATCHES_DIFFERS":
          winning = trade.entry_digit !== null && (prediction === "MATCHES" ? movementDigit === Number(trade.entry_digit) : prediction === "DIFFERS" ? movementDigit !== Number(trade.entry_digit) : false);
          break;
        default:
          throw new Error("Unsupported contract type.");
      }

      const payout = calculateBinaryPayout(exposure, winning);
      sessionNet = calculateBinarySessionNetResult(sessionNet, exposure, winning);
      processedCount += 1;
      processedThisCall += 1;
      lastSettlementOutcome = winning ? "WIN" : "LOSS";
      lastSettlementDigit = movementDigit;
      lastSettlementIndex = processedCount;
      closePrice = movementPrice;
      closeDigit = movementDigit;

      if (payout > 0) {
        const credited = await client.query("UPDATE demo_wallets SET virtual_balance = virtual_balance + $2, updated_at = NOW() WHERE user_id = $1 RETURNING virtual_balance", [trade.user_id, payout.toFixed(2)]);
        walletBalance = Number(credited.rows[0].virtual_balance);
        await client.query("INSERT INTO demo_transactions (user_id, wallet_type, transaction_type, amount, note) VALUES ($1, 'MAIN', 'DEMO_CREDIT', $2, $3)", [trade.user_id, payout.toFixed(2), "Demo movement payout #" + processedCount]);
      }

      if (autoMode && sessionNet <= -stopLoss) closeReason = "STOP_LOSS";
      else if (autoMode && sessionNet >= profitTarget) closeReason = "PROFIT_TARGET";

      if (!closeReason) {
        if (walletBalance >= exposure) {
          const debited = await client.query("UPDATE demo_wallets SET virtual_balance = virtual_balance - $2, updated_at = NOW() WHERE user_id = $1 AND virtual_balance >= $2 RETURNING virtual_balance", [trade.user_id, exposure.toFixed(2)]);
          if (debited.rows[0]) {
            walletBalance = Number(debited.rows[0].virtual_balance);
            await client.query("INSERT INTO demo_transactions (user_id, wallet_type, transaction_type, amount, note) VALUES ($1, 'MAIN', 'DEMO_DEBIT', $2, $3)", [trade.user_id, exposure.toFixed(2), "Demo movement stake #" + (processedCount + 1)]);
          } else closeReason = "ZERO_BALANCE";
        } else closeReason = "ZERO_BALANCE";
      }
      nextTick += 2000;
      if (closeReason) break;
    }

    const stillHasDueMovements = nextTick <= dueTick;
    if (closeReason) {
      const finalStatus = sessionNet >= 0 ? "WON" : "LOST";
      const updated = await client.query(
        "UPDATE demo_trades SET status = $2, simulated_result = $3, processed_movement_count = $4, last_processed_at = to_timestamp($5 / 1000.0), expiry_price = $6, expiry_digit = $7, close_reason = $8, settled_at = NOW(), last_settlement_outcome = $9, last_settlement_digit = $10, last_settlement_index = $11 WHERE id = $1 AND status = 'PENDING' RETURNING id",
        [trade.id, finalStatus, sessionNet.toFixed(2), processedCount, nextTick - 2000, closePrice, closeDigit, closeReason, lastSettlementOutcome, lastSettlementDigit, lastSettlementIndex]
      );
      if (updated.rowCount !== 1) throw new Error("Demo session close was not confirmed.");
      await client.query("COMMIT");
      return NextResponse.json({ active: false, status: closeReason, result: sessionNet, processedMovementCount: processedCount });
    }

    if (processedThisCall > 0) {
      await client.query(
        "UPDATE demo_trades SET simulated_result = $2, processed_movement_count = $3, last_processed_at = to_timestamp($4 / 1000.0), expiry_price = $5, expiry_digit = $6, last_settlement_outcome = $7, last_settlement_digit = $8, last_settlement_index = $9 WHERE id = $1 AND status = 'PENDING'",
        [trade.id, sessionNet.toFixed(2), processedCount, nextTick - 2000, closePrice, closeDigit, lastSettlementOutcome, lastSettlementDigit, lastSettlementIndex]
      );
    }
    await client.query("COMMIT");
    return NextResponse.json({ active: true, result: sessionNet, processedMovementCount: processedCount, catchingUp: stillHasDueMovements });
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
