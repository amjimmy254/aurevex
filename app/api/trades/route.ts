import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  getAssetDecimals,
  getSimulatedPrice, // Use simulated price for demo realism
  MARKET_SYMBOLS
} from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ASSETS = Object.keys(MARKET_SYMBOLS);
const DURATIONS = [1, 5, 10, 15, 30, 60, 86400];
const PAYOUT = 1.95;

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

// Helper to get user email for probability check
async function getUserEmail(userId: string): Promise<string> {
  const result = await db.query(
    `SELECT email FROM app_users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  return result.rows[0]?.email || "";
}

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const trades = await db.query(
    `SELECT * FROM demo_trades WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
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
    const { asset, amount, direction
