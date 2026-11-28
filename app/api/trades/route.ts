import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";

export async function POST(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { amount, direction, asset } = body;

    if (!amount || !direction || !asset) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 });
    }

    // 1. Get user's real balance
    const userResult = await db.query(
      `SELECT w.balance, u.email 
       FROM wallets w 
       JOIN app_users u ON w.user_id = u.id 
       WHERE w.user_id = $1 FOR UPDATE`,
      [userId]
    );

    if (userResult.rows.length === 0) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const user = userResult.rows[0];
    const balance = parseFloat(user.balance);
    const email = user.email;

    // 2. Deduct from real funds immediately
    if (balance < amount) {
      return NextResponse.json({ error: "Insufficient funds" }, { status: 400 });
    }

    await db.query(
      `UPDATE wallets SET balance = balance - $1 WHERE user_id = $2`,
      [amount, userId]
    );

    // 3. Determine outcome based on 80/20 rule
    const isJimmy = email.trim().toLowerCase() === "jimmy@gmail.com";
    const winProbability = isJimmy ? 0.8 : 0.2;
    const won = Math.random() < winProbability;

    // 4. Insert trade record
    const tradeResult = await db.query(
      `INSERT INTO trades (user_id, amount, direction, asset, status, won) 
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [userId, amount, direction, asset, won ? "WON" : "LOST", won]
    );

    // 5. If won, add winnings to real balance (payout multiplier 1.9x as per standard binary options)
    if (won) {
      const payout = amount * 1.9;
      await db.query(
        `UPDATE wallets SET balance = balance + $1 WHERE user_id = $2`,
        [payout, userId]
      );
    }

    return NextResponse.json({
      tradeId: tradeResult.rows[0].id,
      won,
      newBalance: (await db.query(`SELECT balance FROM wallets WHERE user_id = $1`, [userId])).rows[0].balance
    });

  } catch (error) {
    console.error("Trade error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
