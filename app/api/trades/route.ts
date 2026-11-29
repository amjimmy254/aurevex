import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";
import { assignTestOutcome } from "@/lib/test-outcome";
import { getSimulatedPrice } from "@/lib/market-data";

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await request.json();
    const { asset, amount, direction, duration } = body;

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

    // 2. Deduct Real Money from Balance
    // We assume 'amount' is the stake. We deduct it immediately.
    const updateBalanceResult = await db.query(
      `UPDATE app_users 
       SET balance = balance - $1 
       WHERE id = $2 AND balance >= $1
       RETURNING balance`,
      [amount, userId]
    );

    if (updateBalanceResult.rowCount === 0) {
      return NextResponse.json({ error: "Insufficient funds or balance update failed" }, { status: 402 });
    }

    // 3. Determine Win/Loss based on Probability Rule
    // Jimmy@gmail.com -> 80% win chance
    // Others -> 20% win chance
    const won = await assignTestOutcome(
      null as any, // Client not strictly needed if we handle logic here, but passing null for simplicity
      "REAL_SIM",
      "temp-id", // We will generate ID below
      true, // individualWin placeholder
      userEmail
    );

    // 4. Calculate Payout
    // Standard binary payout is usually ~80-90% profit. Let's use 85% for realism.
    const payoutMultiplier = 1.85; 
    const payout = won ? amount * payoutMultiplier : 0;

    // 5. Insert Trade Record
    const tradeId = crypto.randomUUID();
    const currentPrice = getSimulatedPrice(asset);
    
    await db.query(
      `INSERT INTO trades (id, user_id, asset, amount, direction, duration, entry_price, status, payout)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        tradeId,
        userId,
        asset,
        amount,
        direction,
        duration,
        currentPrice,
        won ? "WON" : "LOST",
        payout
      ]
    );

    // 6. Credit Winnings if Won
    if (won) {
      await db.query(
        `UPDATE app_users SET balance = balance + $1 WHERE id = $2`,
        [payout, userId]
      );
    }

    return NextResponse.json({
      success: true,
      tradeId,
      status: won ? "WON" : "LOST",
      payout: won ? payout : 0,
      message: won ? "Trade Won!" : "Trade Lost"
    });

  } catch (error) {
    console.error("Trade error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const trades = await db.query(
    `SELECT * FROM trades WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
    [userId]
  );

  return NextResponse.json(trades.rows);
}
