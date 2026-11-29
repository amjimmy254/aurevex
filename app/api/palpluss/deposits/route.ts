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
    const { amount, transactionId } = body;

    if (!amount || !transactionId) {
      return NextResponse.json({ error: "Missing amount or transaction ID" }, { status: 400 });
    }

    // 1. Check if already deposited
    const existing = await db.query(
      `SELECT id FROM palpluss_deposits WHERE transaction_id = $1 LIMIT 1`,
      [transactionId]
    );

    if (existing.rows.length > 0) {
      return NextResponse.json({ message: "Already processed" }, { status: 200 });
    }

    // 2. Insert Deposit Record
    await db.query(
      `INSERT INTO palpluss_deposits (user_id, amount, transaction_id, status) 
       VALUES ($1, $2, $3, 'PENDING')`,
      [userId, amount, transactionId]
    );

    // 3. Update User Wallet Balance (Real Money)
    await db.query(
      `UPDATE wallets SET balance = balance + $1 WHERE user_id = $2`,
      [amount, userId]
    );

    // 4. Mark Deposit as Completed
    await db.query(
      `UPDATE palpluss_deposits SET status = 'COMPLETED' WHERE transaction_id = $1`,
      [transactionId]
    );

    return NextResponse.json({ message: "Deposit successful" });
  } catch (error) {
    console.error("Deposit error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
