import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    
    // Extract data from Palpluss webhook
    const { event, data } = body;
    
    if (event === "payment.completed") {
      const { user_id, amount, transaction_id } = data;

      // 1. Verify Transaction ID hasn't been processed
      const existing = await db.query(
        `SELECT id FROM palpluss_deposits WHERE transaction_id = $1 LIMIT 1`,
        [transaction_id]
      );

      if (existing.rows.length > 0) {
        return NextResponse.json({ status: "ok" });
      }

      // 2. Record the deposit
      await db.query(
        `INSERT INTO palpluss_deposits (user_id, amount, transaction_id, status) 
         VALUES ($1, $2, $3, 'COMPLETED')`,
        [user_id, amount, transaction_id]
      );

      // 3. Add to Real Wallet Balance
      await db.query(
        `UPDATE wallets SET balance = balance + $1 WHERE user_id = $2`,
        [amount, user_id]
      );

      return NextResponse.json({ status: "ok" });
    }

    return NextResponse.json({ status: "ok" });
  } catch (error) {
    console.error("Webhook error:", error);
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
}
