import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";

export async function GET(request: NextRequest) {
  try {
    const userId = await getAuthenticatedUserId(request);
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // 1. Fetch Real Balance from Wallets Table
    const walletResult = await db.query(
      `SELECT balance FROM wallets WHERE user_id = $1 LIMIT 1`,
      [userId]
    );

    const balance = parseFloat(walletResult.rows[0]?.balance || "0");

    // 2. Fetch Transaction History (Optional but recommended for UX)
    const historyResult = await db.query(
      `SELECT id, amount, type, created_at 
       FROM wallet_transactions 
       WHERE user_id = $1 
       ORDER BY created_at DESC 
       LIMIT 10`,
      [userId]
    );

    const transactions = historyResult.rows.map(row => ({
      id: row.id,
      amount: parseFloat(row.amount),
      type: row.type, // 'DEPOSIT', 'WITHDRAWAL', 'TRADE_WIN', 'TRADE_LOSS'
      date: row.created_at
    }));

    return NextResponse.json({
      balance,
      transactions
    });

  } catch (error) {
    console.error("Wallet Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
