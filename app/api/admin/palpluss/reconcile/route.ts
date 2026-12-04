import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { db } from "@/lib/db";
import { getPalplussClient } from "@/lib/palpluss-sdk";
import type { Transaction } from "@palpluss/sdk";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireAdmin(request: NextRequest) {
  const secret = process.env.AUREVEX_SESSION_SECRET;
  const token = request.cookies.get("aurevex_session")?.value;

  if (!secret || secret.length < 32 || !token) return false;

  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(secret)
    );

    if (!payload.sub || !Number.isInteger(payload.sessionVersion)) {
      return false;
    }

    const result = await db.query(
      `SELECT role, session_version
       FROM app_users
       WHERE id = $1
       LIMIT 1`,
      [payload.sub]
    );

    const admin = result.rows[0];

    return Boolean(
      admin &&
      admin.role === "ADMIN" &&
      Number(admin.session_version) === payload.sessionVersion
    );
  } catch {
    return false;
  }
}

async function listTransactions(type: "STK" | "B2C") {
  const client = getPalplussClient();
  const transactions: Transaction[] = [];

  let cursor: string | undefined;
  let pages = 0;

  do {
    const page = await client.listTransactions({
      type,
      limit: 100,
      ...(cursor ? { cursor } : {})
    });

    transactions.push(...page.items);
    cursor = page.next_cursor ?? undefined;
    pages++;
  } while (cursor && pages < 10);

  return {
    transactions,
    complete: !cursor,
    pages
  };
}

function matchTransaction(
  local: {
    reference: string;
    amount_cents: number | string;
    phone: string;
  },
  transactions: Transaction[]
) {
  const candidates = transactions.filter(
    (tx) => tx.external_reference === local.reference
  );

  const exact = candidates.filter((tx) => {
    return (
      tx.currency === "KES" &&
      Number(tx.amount) * 100 === Number(local.amount_cents) &&
      tx.phone_number === local.phone
    );
  });

  return {
    matchStatus:
      exact.length === 1
        ? "EXACT_MATCH"
        : exact.length > 1
          ? "AMBIGUOUS"
          : candidates.length > 0
            ? "DETAIL_MISMATCH"
            : "NOT_FOUND",

    candidates: exact.length > 0
      ? exact.map((tx) => ({
          transactionId: tx.transaction_id,
          status: tx.status,
          type: tx.type,
          amount: tx.amount,
          currency: tx.currency
        }))
      : candidates.map((tx) => ({
          transactionId: tx.transaction_id,
          status: tx.status,
          type: tx.type,
          amount: tx.amount,
          currency: tx.currency
        }))
  };
}

export async function GET(request: NextRequest) {
  if (!(await requireAdmin(request))) {
    return NextResponse.json(
      { error: "Administrator access required." },
      { status: 403 }
    );
  }

  try {
    const [depositRows, withdrawalRows, legacyFeeRows] = await Promise.all([
      db.query(
        `SELECT
           d.id,
           d.reference,
           d.amount_cents,
           d.phone_number AS phone,
           d.status,
           t.status AS ledger_status
         FROM palpluss_deposits d
         JOIN real_money_transactions t
           ON t.id = d.transaction_id
          AND t.user_id = d.user_id
         WHERE d.status = 'AWAITING_PAYMENT'
           AND t.status = 'PENDING'
         ORDER BY d.created_at ASC
         LIMIT 200`
      ),

      db.query(
        `SELECT
           w.id,
           t.source_reference AS reference,
           COALESCE(w.net_amount_cents, w.amount_cents) AS amount_cents,
           w.amount_cents AS gross_amount_cents,
           w.fee_cents,
           w.net_amount_cents,
           w.requested_amount_cents,
           w.destination_phone AS phone,
           w.status,
           t.status AS ledger_status
         FROM palpluss_withdrawals w
         JOIN real_funds_transactions t
           ON t.id = w.transaction_id
          AND t.user_id = w.user_id
         WHERE w.status = 'PROCESSING'
           AND w.payout_id IS NULL
           AND t.transaction_type = 'WITHDRAWAL'
           AND t.metadata->>'provider' = 'PALPLUSS'
         ORDER BY w.created_at ASC
         LIMIT 200`
      ),
      db.query(
        `SELECT
           w.id,
           t.source_reference AS reference,
           w.status,
           t.status AS ledger_status,
           w.requested_amount_cents,
           w.amount_cents,
           w.fee_cents,
           w.net_amount_cents,
           t.created_at
         FROM palpluss_withdrawals w
         JOIN real_funds_transactions t
           ON t.id = w.transaction_id
          AND t.user_id = w.user_id
         WHERE w.fee_cents IS NULL
            OR w.net_amount_cents IS NULL
         ORDER BY t.created_at ASC
         LIMIT 200`
      )
    ]);

    const [stk, b2c] = await Promise.all([
      listTransactions("STK"),
      listTransactions("B2C")
    ]);

    let serviceWalletBalance: {
      availableBalance: number;
      ledgerBalance: number;
      currency: string;
      updatedAt: string | null;
    } | null = null;
    let serviceWalletBalanceError: string | null = null;

    try {
      const balance = await getPalplussClient().getServiceBalance();
      serviceWalletBalance = {
        availableBalance: Number(balance.availableBalance),
        ledgerBalance: Number(balance.ledgerBalance),
        currency: String(balance.currency),
        updatedAt: balance.updatedAt ?? null
      };
    } catch (error) {
      console.error("PalPluss service wallet balance lookup failed:", error);
      serviceWalletBalanceError = "Service wallet balance could not be checked.";
    }

    const deposits = depositRows.rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      localStatus: row.status,
      ledgerStatus: row.ledger_status,
      ...matchTransaction(row, stk.transactions)
    }));

    const withdrawals = withdrawalRows.rows.map((row) => ({
      id: row.id,
      reference: row.reference,
      localStatus: row.status,
      ledgerStatus: row.ledger_status,
      grossAmountKES: Number(row.gross_amount_cents) / 100,
      feeKES: row.fee_cents == null ? null : Number(row.fee_cents) / 100,
      providerPayoutKES: Number(row.amount_cents) / 100,
      requestedAmountKES: row.requested_amount_cents == null
        ? null
        : Number(row.requested_amount_cents) / 100,
      ...matchTransaction(row, b2c.transactions)
    }));

    return NextResponse.json(
      {
        success: true,
        readOnly: true,
        provider: "PALPLUSS",
        serviceWalletBalance,
        serviceWalletBalanceError,
        legacyFeeRecords: legacyFeeRows.rows,
        paginationComplete: {
          stk: stk.complete,
          b2c: b2c.complete
        },
        pagesChecked: {
          stk: stk.pages,
          b2c: b2c.pages
        },
        summary: {
          depositsChecked: deposits.length,
          withdrawalsChecked: withdrawals.length,
          depositMatches: deposits.filter(
            (x) => x.matchStatus === "EXACT_MATCH"
          ).length,
          withdrawalMatches: withdrawals.filter(
            (x) => x.matchStatus === "EXACT_MATCH"
          ).length
        },
        deposits,
        withdrawals
      },
      {
        headers: {
          "Cache-Control": "no-store"
        }
      }
    );
  } catch (error) {
    console.error("PalPluss reconciliation inspection failed:", error);

    return NextResponse.json(
      { error: "Could not inspect PalPluss transactions." },
      { status: 503 }
    );
  }
}
