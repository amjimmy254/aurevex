import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";
import { getPalplussSdkTransaction } from "@/lib/palpluss-sdk";
import { reconcilePalplussStkDeposit } from "@/lib/palpluss-stk-reconciliation";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in to reconcile deposits." },
      { status: 401 }
    );
  }

  try {
    const result = await db.query(
      `SELECT
         id,
         reference,
         palpluss_transaction_id,
         phone_number,
         amount_cents
       FROM palpluss_deposits
       WHERE user_id = $1
         AND status = 'AWAITING_PAYMENT'
         AND palpluss_transaction_id IS NOT NULL
       ORDER BY created_at ASC
       LIMIT 25`,
      [userId]
    );

    const results = [];

    for (const deposit of result.rows) {
      try {
        const providerTransaction =
          await getPalplussSdkTransaction(
            deposit.palpluss_transaction_id
          );

        const providerAmountCents = Math.round(
          Number(providerTransaction.amount) * 100
        );

        if (
          providerTransaction.transaction_id !==
            deposit.palpluss_transaction_id ||
          providerTransaction.type !== "STK" ||
          providerTransaction.external_reference !==
            deposit.reference ||
          providerTransaction.currency !== "KES" ||
          !Number.isSafeInteger(providerAmountCents) ||
          providerAmountCents !== Number(deposit.amount_cents) ||
          providerTransaction.phone_number !==
            deposit.phone_number
        ) {
          results.push({
            reference: deposit.reference,
            status: "VERIFICATION_MISMATCH"
          });

          continue;
        }

        if (providerTransaction.status !== "SUCCESS") {
          results.push({
            reference: deposit.reference,
            status: "AWAITING_PROVIDER",
            providerStatus: providerTransaction.status
          });

          continue;
        }

        const reconciliation =
          await reconcilePalplussStkDeposit(
            providerTransaction
          );

        results.push({
          reference: deposit.reference,
          status: reconciliation.status,
          walletCredited:
            reconciliation.walletCredited ?? false,
          alreadyProcessed:
            reconciliation.alreadyProcessed ?? false
        });
      } catch (error) {
        console.error(
          "Pending PalPluss deposit reconciliation failed:",
          error
        );

        results.push({
          reference: deposit.reference,
          status: "RECONCILIATION_FAILED"
        });
      }
    }

    return NextResponse.json(
      {
        success: true,
        checked: results.length,
        results
      },
      {
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  } catch (error) {
    console.error(
      "Pending PalPluss deposits lookup failed:",
      error
    );

    return NextResponse.json(
      { error: "Could not reconcile pending deposits." },
      { status: 500 }
    );
  }
}
