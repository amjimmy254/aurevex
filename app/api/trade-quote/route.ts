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
      return NextResponse.json({ error: "Missing details" }, { status: 400 });
    }

    // 1. Get User's Real Balance (from Wallet table linked to Palpluss)
    const walletResult = await db.query(
      `SELECT balance FROM wallets WHERE user_id = $1 LIMIT 1`,
      [userId]
    );

    const balance = parseFloat(walletResult.rows[0]?.balance || "0");

    // 2. Check if user has enough funds
    if (balance < amount) {
      return NextResponse.json({ 
        success: false, 
        message: "Insufficient real funds" 
      }, { status: 402 });
    }

    // 3. Calculate Payout (Standard Binary Option: 1.9x)
    const payoutMultiplier = 1.9;
    const potentialPayout = amount * payoutMultiplier;
    const profit = potentialPayout - amount;

    return NextResponse.json({
      success: true,
      potentialPayout,
      profit,
      balance,
      currency: "USD" // Or your local currency
    });

  } catch (error) {
    console.error("Quote Error:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
