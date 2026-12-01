import { NextRequest, NextResponse } from "next/server";
import { reconcilePalplussStkDeposit } from "@/lib/palpluss-stk-reconciliation";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";
import { getPalplussSdkTransaction } from "@/lib/palpluss-sdk";
export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in to check your deposit." },
      { status: 401 }
    );
  }

const reference = request.nextUrl.searchParams.get("reference");

if (reference && reference.length > 100) {
    return NextResponse.json(
      { error: "A valid deposit reference is required." },
      { status: 400 }
    );
  }

  try {
    const result = await db.query(
     `SELECT
   id,
   transaction_id,
   reference,
   palpluss_transaction_id,
   phone_number,
   amount_cents,
   currency,
   status,
   mpesa_receipt,
   updated_at
 FROM palpluss_deposits
WHERE user_id = $2
  AND reference = COALESCE(
    $1,
    (
      SELECT reference
      FROM palpluss_deposits
      WHERE user_id = $2
        AND status = 'AWAITING_PAYMENT'
        AND palpluss_transaction_id IS NOT NULL
        AND created_at >= NOW() - INTERVAL '24 hours'
      ORDER BY created_at DESC
      LIMIT 1
    )
  )
LIMIT 1`,
      [reference, userId]
    );

    if (!result.rows[0]) {
      return NextResponse.json(
        { error: "Palpluss deposit not found." },
        { status: 404 }
      );
    }

    const deposit = result.rows[0];
    if (!deposit.palpluss_transaction_id) {
  return NextResponse.json(
    { error: "PalPluss transaction ID is missing." },
    { status: 409 }
  );
}

let providerTransaction;

try {
  providerTransaction = await getPalplussSdkTransaction(
    deposit.palpluss_transaction_id
  );
} catch (error) {
  console.error("PalPluss deposit verification failed:", error);

  return NextResponse.json(
    { error: "Could not verify this payment with PalPluss." },
    { status: 503 }
  );
}

const providerAmountCents = Math.round(
  Number(providerTransaction.amount) * 100
);

if (
providerTransaction.transaction_id !== deposit.palpluss_transaction_id ||
  providerTransaction.type !== "STK" ||
  providerTransaction.external_reference !== deposit.reference ||
  providerTransaction.currency !== "KES" ||
  providerAmountCents !== Number(deposit.amount_cents) ||
  providerTransaction.phone_number !== deposit.phone_number
) {
  return NextResponse.json(
    { error: "PalPluss transaction details do not match this deposit." },
    { status: 409 }
  );
}
    if (providerTransaction.status === "SUCCESS") {
  try {
    const reconciliation =
      await reconcilePalplussStkDeposit(providerTransaction);

    return NextResponse.json(
      {
        reference: deposit.reference,
        providerVerified: true,
        providerStatus: providerTransaction.status,
        amount: Number(deposit.amount_cents) / 100,
        currency: deposit.currency,
        status: reconciliation.status,
        walletCredited: reconciliation.walletCredited ?? false,
        alreadyProcessed: reconciliation.alreadyProcessed ?? false,
        receipt: deposit.mpesa_receipt
      },
      {
        headers: { "Cache-Control": "no-store" }
      }
    );
  } catch (error) {
    console.error("PalPluss status reconciliation failed:", error);

    return NextResponse.json(
      { error: "Verified payment reconciliation failed." },
      { status: 500 }
    );
  }
}

    return NextResponse.json(
      {
        reference: deposit.reference,
        providerVerified: true,
providerStatus: providerTransaction.status,
        amount: Number(deposit.amount_cents) / 100,
        currency: deposit.currency,
        status: deposit.status,
        receipt: deposit.mpesa_receipt,
        updatedAt: deposit.updated_at
      },
      {
        headers: { "Cache-Control": "no-store" }
      }
    );
  } catch (error) {
    console.error("Palpluss deposit status lookup error:", error);

    return NextResponse.json(
      { error: "Could not check Palpluss deposit status." },
      { status: 500 }
    );
  }
}
