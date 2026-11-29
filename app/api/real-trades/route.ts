import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getAssetDecimals,
  getHistoricalPrice,
  getLivePrice,
  MARKET_SYMBOLS
} from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ASSETS = Object.keys(MARKET_SYMBOLS);
const DURATIONS = [1, 5, 10, 15, 30, 60, 86400];
const PAYOUT = 1.95;
const LIVE_PRICE_MAX_AGE_MS = 120_000;

type ContractType =
  | "DIRECTIONAL"
  | "EVEN_ODD"
  | "OVER_UNDER"
  | "MATCHES_DIFFERS";

function error(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

function getPriceDigit(price: number, decimals: number) {
  return Number(price.toFixed(decimals).replace(".", "").slice(-1));
}

function isWinning(
  contractType: ContractType,
  prediction: string,
  entryPrice: number,
  currentPrice: number,
  entryDigit: number | null,
  currentDigit: number
) {
  switch (contractType) {
    case "DIRECTIONAL":
      return prediction === "CALL"
        ? currentPrice > entryPrice
        : prediction === "PUT"
          ? currentPrice < entryPrice
          : false;

    case "EVEN_ODD":
      return prediction === "EVEN"
        ? currentDigit % 2 === 0
        : prediction === "ODD"
          ? currentDigit % 2 !== 0
          : false;

    case "OVER_UNDER":
      if (entryDigit === null) return false;

      return prediction === "OVER"
        ? currentDigit > entryDigit
        : prediction === "UNDER"
          ? currentDigit < entryDigit
          : false;

    case "MATCHES_DIFFERS":
      if (entryDigit === null) return false;

      return prediction === "MATCHES"
        ? currentDigit === entryDigit
        : prediction === "DIFFERS"
          ? currentDigit !== entryDigit
          : false;

    default:
      return false;
  }
}

async function settleExpiredReal(userId: string) {
  const expired = await db.query(
    `SELECT id
     FROM real_mode_simulated_trades
     WHERE user_id = $1
       AND status = 'OPEN'
       AND created_at + expiry_seconds * INTERVAL '1 second' <= NOW()
     ORDER BY created_at ASC`,
    [userId]
  );

  for (const item of expired.rows) {
    let client;
    try {
      client = await db.connect();
      await client.query("BEGIN");

      const locked = await client.query(
        `SELECT *
         FROM real_mode_simulated_trades
         WHERE id = $1
           AND user_id = $2
           AND status = 'OPEN'
         FOR UPDATE`,
        [item.id, userId]
      );

      const trade = locked.rows[0];

      if (!trade) {
        await client.query("COMMIT");
        continue;
      }

      const stake = Number(trade.amount);
      const entryPrice = Number(trade.entry_price);
      const createdAt = new Date(trade.created_at).getTime();
      const expiryAt =
        createdAt + Number(trade.expiry_seconds) * 1000;

      if (
        !Number.isFinite(stake) ||
        stake <= 0 ||
        !Number.isFinite(entryPrice) ||
        !Number.isFinite(expiryAt)
      ) {
        throw new Error("Invalid expired trade values.");
      }

      let exitPrice: number;
      let exitDecimals: number;

      try {
        exitPrice =
          Date.now() - expiryAt < LIVE_PRICE_MAX_AGE_MS
            ? await getLivePrice(trade.asset)
            : await getHistoricalPrice(trade.asset, expiryAt);

        exitDecimals = await getAssetDecimals(trade.asset);
      } catch (priceError) {
        // Leave the trade OPEN so the next GET retries settlement.
        await client.query("ROLLBACK");
        console.error("Settlement price unavailable:", priceError);
        continue;
      }

      const exitDigit = getPriceDigit(exitPrice, exitDecimals);

      const entryDigit =
        trade.entry_digit == null
          ? null
          : Number(trade.entry_digit);

      // FIXED: Completed the isWinning call here
      const won = isWinning(
        trade.contract_type as ContractType,
        trade.prediction,
        entryPrice,
        exitPrice,
        entryDigit,
        exitDigit
      );

      // Calculate profit/loss
      let profit = 0;
      if (won) {
        profit = stake * (PAYOUT - 1);
      } else {
        profit = -stake;
      }

      // Update trade status
      await client.query(
        `UPDATE real_mode_simulated_trades 
         SET status = $1, profit = $2, exit_price = $3, exit_digit = $4
         WHERE id = $5`,
        [won ? "WON" : "LOST", profit, exitPrice, exitDigit, trade.id]
      );

      // Update user balance
      await client.query(
        `UPDATE wallets 
         SET balance = balance + $1 
         WHERE user_id = $2`,
        [profit, userId]
      );

      await client.query("COMMIT");
      
    } catch (err) {
      if (client) {
        await client.query("ROLLBACK");
      }
      console.error("Error settling trade:", err);
    } finally {
      if (client) {
        client.release();
      }
    }
  }
}

// You likely need a GET endpoint to trigger this settlement
export async function GET(req: NextRequest) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) {
    return error("Unauthorized", 401);
  }

  await settleExpiredReal(userId);

  return NextResponse.json({ success: true });
}
