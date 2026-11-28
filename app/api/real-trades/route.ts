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
    const client = await db.connect();

    try {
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

      const won = isWinning(
        trade.contract_type as ContractType,
        String(trade.direction),
        entryPrice,
        exitPrice,
        entryDigit,
        exitDigit
      );

      const draw =
        trade.contract_type === "DIRECTIONAL" &&
        exitPrice === entryPrice;

      const payout = draw
        ? stake
        : won
          ? Number((stake * PAYOUT).toFixed(2))
          : 0;

      const netResult = Number(
        (payout - stake).toFixed(2)
      );

      await client.query(
        `UPDATE real_mode_simulated_trades
         SET status = 'EXPIRED',
             cash_out_amount = $3,
             net_result = $4,
             exit_price = $5,
             exit_digit = $6,
             settled_at = NOW()
         WHERE id = $1
           AND user_id = $2
           AND status = 'OPEN'`,
        [
          trade.id,
          userId,
          payout.toFixed(2),
          netResult.toFixed(2),
          exitPrice,
          exitDigit
        ]
      );

      if (payout > 0) {
        await client.query(
          `INSERT INTO real_wallets (user_id)
           VALUES ($1)
           ON CONFLICT (user_id) DO NOTHING`,
          [userId]
        );

        const walletResult = await client.query(
          `SELECT id
           FROM real_wallets
           WHERE user_id = $1
           FOR UPDATE`,
          [userId]
        );

        const wallet = walletResult.rows[0];

        if (!wallet) {
          throw new Error("Wallet unavailable.");
        }

        await client.query(
          `UPDATE real_wallets
           SET available_balance = available_balance + $2,
               updated_at = NOW()
           WHERE id = $1`,
          [wallet.id, payout.toFixed(2)]
        );

        await client.query(
          `INSERT INTO real_money_transactions (
             wallet_id, user_id, transaction_type, status,
             amount, currency, provider, idempotency_key,
             note, metadata
           )
           VALUES (
             $1, $2, 'TRADE_PAYOUT', 'SUCCEEDED',
             $3, 'KES', 'DERIV', $4, $5, $6::jsonb
           )`,
          [
            wallet.id,
            userId,
            payout.toFixed(2),
            `aurevex-expiry:${trade.id}`,
            "Trade expiry settlement",
            JSON.stringify({
              simulationOnly: false,
              tradeId: trade.id,
              exitPrice,
              exitDigit
            })
          ]
        );
      }

      await client.query("COMMIT");
    } catch (settlementError) {
      await client.query("ROLLBACK");
      console.error(
        "Trade expiry settlement error:",
        settlementError
      );
    } finally {
      client.release();
    }
  }
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return error("Please log in again.", 401);
  }

  const requestedLimit = Number(
    request.nextUrl.searchParams.get("limit") || 50
  );

  const limit = Number.isInteger(requestedLimit)
    ? Math.min(Math.max(requestedLimit, 1), 100)
    : 50;

  try {
    await settleExpiredReal(userId);

    const result = await db.query(
      `SELECT *
       FROM (
         SELECT
           id,
           asset,
           contract_type,
           direction,
           amount,
           currency,
           expiry_seconds,
           entry_digit,
           expiry_digit,
           status,
           payout,
           profit,
           created_at,
           settled_at,
           FALSE AS simulation_only
         FROM real_trades
         WHERE user_id = $1

         UNION ALL

         SELECT
           id,
           asset,
           contract_type,
           direction,
           amount,
           currency,
           expiry_seconds,
           entry_digit,
           exit_digit AS expiry_digit,
           status,
           cash_out_amount AS payout,
           net_result AS profit,
           created_at,
           settled_at,
           FALSE AS simulation_only
         FROM real_mode_simulated_trades
         WHERE user_id = $1
       ) AS combined_trades
       ORDER BY created_at DESC
       LIMIT $2`,
      [userId, limit]
    );

    const walletResult = await db.query(
      `SELECT available_balance, reserved_balance, currency
       FROM real_wallets
       WHERE user_id = $1
       LIMIT 1`,
      [userId]
    );

    const wallet = walletResult.rows[0];

    return NextResponse.json(
      {
        trades: result.rows,
        wallet: {
          availableBalance: Number(wallet?.available_balance ?? 0),
          reservedBalance: Number(wallet?.reserved_balance ?? 0),
          currency: wallet?.currency ?? "KES"
        }
      },
      {
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  } catch (err) {
    console.error("REAL trades history error:", err);

    return error("Could not load REAL trade history.", 500);
  }
}

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return error("Please log in again.", 401);
  }

  let body: any;

  try {
    body = await request.json();
  } catch {
    return error("Invalid request body.");
  }

  /*
   * CASH OUT
   *
   * Closes an open position at the live Deriv price and
   * credits the wallet inside the same transaction.
   */
  if (body.action === "CASH_OUT") {
    const tradeId = String(body.tradeId || "").trim();

    if (!tradeId) {
      return error("Select a position to cash out.");
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");

      const locked = await client.query(
        `SELECT
           id,
           asset,
           contract_type,
           direction,
           amount,
           expiry_seconds,
           entry_price,
           entry_digit,
           created_at
         FROM real_mode_simulated_trades
         WHERE id::text = $1
           AND user_id = $2
           AND status = 'OPEN'
         FOR UPDATE`,
        [tradeId, userId]
      );

      const trade = locked.rows[0];

      if (!trade) {
        await client.query("ROLLBACK");

        return error(
          "This position is no longer active.",
          409
        );
      }

      const now = Date.now();
      const createdAt = new Date(trade.created_at).getTime();
      const durationMs =
        Number(trade.expiry_seconds) * 1000;

      if (
        !Number.isFinite(createdAt) ||
        !Number.isFinite(durationMs) ||
        durationMs <= 0
      ) {
        throw new Error("Invalid position timing.");
      }

      const expiryAt = createdAt + durationMs;

      if (now >= expiryAt) {
        await client.query("ROLLBACK");

        return error(
          "This position has expired. Refresh your trades to see its settled result.",
          409
        );
      }

      const stake = Number(trade.amount);
      const entryPrice = Number(trade.entry_price);

      if (
        !Number.isFinite(stake) ||
        stake <= 0 ||
        !Number.isFinite(entryPrice)
      ) {
        throw new Error("Invalid position values.");
      }

      let currentPrice: number;
      let currentDecimals: number;

      try {
        [currentPrice, currentDecimals] = await Promise.all([
          getLivePrice(trade.asset),
          getAssetDecimals(trade.asset)
        ]);
      } catch (priceError) {
        await client.query("ROLLBACK");
        console.error("Live price unavailable:", priceError);

        return error(
          "Live market price unavailable. Position not closed.",
          503
        );
      }

      const currentDigit = getPriceDigit(
        currentPrice,
        currentDecimals
      );

      const cashOutWins = isWinning(
        trade.contract_type as ContractType,
        String(trade.direction),
        entryPrice,
        currentPrice,
        trade.entry_digit == null
          ? null
          : Number(trade.entry_digit),
        currentDigit
      );

      const elapsedFraction = Math.max(
        0,
        Math.min(1, (now - createdAt) / durationMs)
      );

      const rawValue = cashOutWins
        ? stake * (1 + (PAYOUT - 1) * elapsedFraction)
        : stake * (1 - elapsedFraction);

      const cashOutAmount = Math.max(
        0.01,
        Math.round(rawValue * 100) / 100
      );

      const netResult =
        Math.round((cashOutAmount - stake) * 100) / 100;

      await client.query(
        `UPDATE real_mode_simulated_trades
         SET status = 'CASHED_OUT',
             cash_out_amount = $3,
             net_result = $4,
             exit_price = $5,
             exit_digit = $6,
             settled_at = NOW()
         WHERE id = $1
           AND user_id = $2
           AND status = 'OPEN'`,
        [
          trade.id,
          userId,
          cashOutAmount.toFixed(2),
          netResult.toFixed(2),
          currentPrice,
          currentDigit
        ]
      );

      await client.query(
        `INSERT INTO real_wallets (user_id)
         VALUES ($1)
         ON CONFLICT (user_id) DO NOTHING`,
        [userId]
      );

      const walletResult = await client.query(
        `SELECT id
         FROM real_wallets
         WHERE user_id = $1
         FOR UPDATE`,
        [userId]
      );

      const wallet = walletResult.rows[0];

      if (!wallet) {
        throw new Error("Wallet unavailable.");
      }

      await client.query(
        `UPDATE real_wallets
         SET available_balance = available_balance + $2,
             updated_at = NOW()
         WHERE id = $1`,
        [wallet.id, cashOutAmount.toFixed(2)]
      );

      await client.query(
        `INSERT INTO real_money_transactions (
           wallet_id, user_id, transaction_type, status,
           amount, currency, provider, idempotency_key,
           note, metadata
         )
         VALUES (
           $1, $2, 'TRADE_PAYOUT', 'SUCCEEDED',
           $3, 'KES', 'DERIV', $4, $5, $6::jsonb
         )`,
        [
          wallet.id,
          userId,
          cashOutAmount.toFixed(2),
          `aurevex-cashout:${trade.id}`,
          "Trade cash-out",
          JSON.stringify({
            simulationOnly: false,
            tradeId: trade.id,
            exitPrice: currentPrice,
            exitDigit: currentDigit
          })
        ]
      );

      await client.query("COMMIT");

      return NextResponse.json({
        message: "Position closed successfully. Wallet credited.",
        tradeId: trade.id,
        status: "CASHED_OUT",
        cashOutAmount,
        netResult,
        exitPrice: currentPrice,
        exitDigit: currentDigit,
        simulationOnly: false,
        walletCredited: true
      });
    } catch (err) {
      await client.query("ROLLBACK");

      console.error("Cash-out error:", err);

      return error(
        "Could not close the position.",
        500
      );
    } finally {
      client.release();
    }
  }

  /*
   * OPEN A POSITION
   */
