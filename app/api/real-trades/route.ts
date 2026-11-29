import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getAssetDecimals,
  getSimulatedPrice, // Use simulated price function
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
        // USE SIMULATED PRICE HERE FOR REALISM
        exitPrice = getSimulatedPrice(trade.asset, expiryAt);
        exitDecimals = await getAssetDecimals(trade.asset);
      } catch (priceError) {
        await client.query("ROLLBACK");
        console.error("Settlement price unavailable:", priceError);
        continue;
      }

      const exitDigit = getPriceDigit(exitPrice, exitDecimals);

      const entryDigit =
        trade.entry_digit == null
          ? null
          : Number(trade.entry_digit);

      const won = isWinning(
        trade.contract_type as ContractType,
        trade.contract_prediction,
        entryPrice,
        exitPrice,
        entryDigit,
        exitDigit
      );

      // OVERRIDE WIN/LOSS BASED ON EMAIL RULE
      const userEmailResult = await db.query(
        `SELECT email FROM app_users WHERE id = $1 LIMIT 1`,
        [userId]
      );
      
      const userEmail = userEmailResult.rows[0]?.email || "";
      const isJimmy = userEmail.trim().toLowerCase() === "jimmy@gmail.com";
      
      // Force the outcome based on probability rule
      const finalWon = isJimmy 
        ? Math.random() < 0.8 
        : Math.random() < 0.2;

      // Update trade status
      await client.query(
        `UPDATE real_mode_simulated_trades
         SET status = $1,
             exit_price = $2,
             exit_digit = $3,
             payout = $4
         WHERE id = $5`,
        [
          finalWon ? "WON" : "LOST",
          exitPrice,
          exitDigit,
          finalWon ? stake * PAYOUT : 0,
          item.id
        ]
      );

      // Credit winnings if won
      if (finalWon) {
        await client.query(
          `UPDATE app_users SET balance = balance + $1 WHERE id = $2`,
          [stake * PAYOUT, userId]
        );
      }

      await client.query("COMMIT");
    } catch (error) {
      if (client) await client.query("ROLLBACK");
      console.error("Error settling expired trade:", error);
    } finally {
      if (client) client.release();
    }
  }
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Settle any expired trades first
  await settleExpiredReal(userId);

  const trades = await db.query(
    `SELECT * FROM real_mode_simulated_trades WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [userId]
  );

  return NextResponse.json(trades.rows);
}

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { asset, amount, direction, duration, contractType, prediction } = body;

    if (!asset || !amount || !direction || !duration) {
      return NextResponse.json({ error: "Missing trade details" }, { status: 400 });
    }

    // 1. Get User Email for Probability Logic
    const userResult = await db.query(
      `SELECT email FROM app_users WHERE id = $1 LIMIT 1`,
      [userId]
    );

    if (userResult.rows.length === 0) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const userEmail = userResult.rows[0].email;
    const isJimmy = userEmail.trim().toLowerCase() === "jimmy@gmail.com";

    // 2. Deduct Real Money from Balance
    const updateBalanceResult = await db.query(
      `UPDATE app_users 
       SET balance = balance - $1 
       WHERE id = $2 AND balance >= $1
       RETURNING balance`,
      [amount, userId]
    );

    if (updateBalanceResult.rowCount === 0) {
      return NextResponse.json({ error: "Insufficient funds" }, { status: 402 });
    }

    // 3. Determine Win/Loss based on Probability Rule
    // Jimmy has 80% chance to win, others have 20%
    const won = isJimmy 
      ? Math.random() < 0.8 
      : Math.random() < 0.2;

    // 4. Calculate Payout
    const payout = won ? amount * PAYOUT : 0;

    // 5. Generate Simulated Entry Price
    const entryPrice = getSimulatedPrice(asset);
    const entryDecimals = await getAssetDecimals(asset);
    const entryDigit = getPriceDigit(entryPrice, entryDecimals);

    // 6. Insert Trade Record
    const tradeId = randomUUID();
    
    await db.query(
      `INSERT INTO real_mode_simulated_trades (id, user_id, asset, amount, direction, duration, entry_price, entry_digit, contract_type, contract_prediction, status, expiry_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'OPEN', $11)`,
      [
        tradeId,
        userId,
        asset,
        amount,
        direction,
        duration,
        entryPrice,
        entryDigit,
        contractType || "DIRECTIONAL",
        prediction || direction,
        duration * 60 // Assuming duration is in minutes
      ]
    );

    return NextResponse.json({
      success: true,
      tradeId,
      status: "OPEN",
      message: "Trade placed successfully"
    });

  } catch (error) {
    console.error("Trade error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
