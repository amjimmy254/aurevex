import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in again." },
      { status: 401 }
    );
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    // Prevent a Demo trade from opening during the reset.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [userId]
    );

    // Close out only currently open Demo positions during a wallet reset.
    // Keep completed trade history and the Demo transaction ledger.
    await client.query(
      "DELETE FROM demo_trades WHERE user_id = $1 AND status = 'PENDING'",
      [userId]
    );

    // Restore the Demo wallet to $2,000.
    const wallet = await client.query(
      `INSERT INTO demo_wallets (user_id, virtual_balance)
       VALUES ($1, 2000.00)
       ON CONFLICT (user_id)
       DO UPDATE SET
         virtual_balance = 2000.00,
         updated_at = NOW()
       RETURNING virtual_balance`,
      [userId]
    );

    await client.query("COMMIT");

    return NextResponse.json({
      success: true,
      virtualBalance: Number(wallet.rows[0].virtual_balance)
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Demo reset error:", error);

    return NextResponse.json(
      { error: "Could not reset the Demo account." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
