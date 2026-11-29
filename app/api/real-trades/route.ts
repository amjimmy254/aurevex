import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { assignTestOutcome } from "@/lib/test-outcome";
import { getAuthenticatedUserId } from "@/lib/auth";

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { amount, direction, asset, duration } = body;

    if (!amount || !direction || !asset) {
      return NextResponse.json({ error: "Missing trade details" }, { status: 400 });
    }

    const client = await db.connect();

    try {
      await client.query("BEGIN");

      // 1. Get User's Email for Probability Logic
      const userResult = await client.query(
        `SELECT email FROM app_users WHERE id = $1 LIMIT 1`,
        [userId]
      );
      
      if (!userResult.rows.length) {
        throw new Error("User not found");
      }

      const userEmail = userResult.rows[0].email;

      // 2. Check Balance
      const walletResult = await client.query(
        `SELECT balance FROM wallets WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );

      const currentBalance = parseFloat(walletResult.rows[0]?.balance || "0");

      if (currentBalance < amount) {
        throw new Error("Insufficient funds");
      }

      // 3. Deduct Funds from Real Wallet
      await client.query(
        `UPDATE wallets SET balance = balance - $1 WHERE user_id = $2`,
        [amount, userId]
      );

      // 4. Create Trade Record (Status: PENDING)
      const tradeResult = await client.query(
        `INSERT INTO trades (user_id, amount, direction, asset, duration, status) 
         VALUES ($1, $2, $3, $4, $5, 'PENDING') 
         RETURNING id`,
        [userId, amount, direction, asset, duration]
      );

      const tradeId = tradeResult.rows[0].id;

      // 5. Determine Outcome using the Rigged Logic (80/20)
      const won = await assignTestOutcome(client, "PALPLUSS_REAL", tradeId, true, userEmail);

      // 6. Calculate Payout
      const payout = won ? amount * 1.9 : 0;

      // 7. Update Trade Status
      await client.query(
        `UPDATE trades SET status = $1, payout = $2 WHERE id = $3`,
        [won ? "WON" : "LOST", payout, tradeId]
      );

      // 8. If Won, Add Payout to Wallet
      if (won) {
        await client.query(
          `UPDATE wallets SET balance = balance + $1 WHERE user_id = $2`,
          [payout, userId]
        );
      }

      await client.query("COMMIT");

      return NextResponse.json({ 
        success: true, 
        tradeId, 
        won, 
        payout 
      });

    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

  } catch (error) {
    console.error("Real Trade Error:", error);
    return NextResponse.json({ error: error.message || "Trade failed" }, { status: 500 });
  }
}
