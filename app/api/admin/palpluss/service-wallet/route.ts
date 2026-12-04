import { NextRequest, NextResponse } from "next/server";

import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";
import { getPalplussServiceWalletBalance } from "@/lib/palpluss";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in again." },
      { status: 401 }
    );
  }

  const userResult = await db.query(
    "SELECT role FROM app_users WHERE id = $1 LIMIT 1",
    [userId]
  );

  if (userResult.rows[0]?.role !== "ADMIN") {
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 }
    );
  }

  try {
    const balance = await getPalplussServiceWalletBalance();

    return NextResponse.json(
      {
        success: true,
        serviceWallet: {
          currency: balance.currency,
          availableBalance: balance.availableBalance,
          ledgerBalance: balance.ledgerBalance,
          updatedAt: balance.updatedAt ?? null
        }
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("PalPluss service wallet balance lookup failed:", {
      name: error instanceof Error ? error.name : "UnknownError"
    });

    return NextResponse.json(
      { error: "Could not retrieve the PalPluss service wallet balance." },
      { status: 502 }
    );
  }
}
