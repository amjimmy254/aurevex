import "server-only";

import { db } from "@/lib/db";
import type { Transaction } from "@palpluss/sdk";

type ReconciliationResult = {
  verified: true;
  walletCredited?: boolean;
  alreadyProcessed?: boolean;
  processing?: boolean;
  status: string;
};

export async function reconcilePalplussStkDeposit(
  transaction: Transaction
): Promise<ReconciliationResult> {
  if (
    transaction.type !== "STK" ||
    transaction.currency !== "KES" ||
    typeof transaction.external_reference !== "string" ||
    !transaction.external_reference.trim()
  ) {
    throw new Error("INVALID_VERIFIED_STK_TRANSACTION");
  }

  if (transaction.status !== "SUCCESS") {
    return {
      verified: true,
      processing: true,
      status: transaction.status
    };
  }

  const amountCents = Number(transaction.amount) * 100;

  if (
    !Number.isSafeInteger(amountCents) ||
    amountCents < 100
  ) {
    throw new Error("INVALID_VERIFIED_STK_AMOUNT");
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `SELECT
         d.id,
         d.user_id,
         d.transaction_id,
         d.reference,
         d.amount_cents,
         d.phone_number,
         d.palpluss_transaction_id,
         d.status,
         t.amount AS transaction_amount,
         t.status AS transaction_status,
         t.transaction_type,
         t.currency AS transaction_currency,
         t.provider
       FROM palpluss_deposits d
       JOIN real_money_transactions t
         ON t.id = d.transaction_id
        AND t.user_id = d.user_id
       WHERE d.reference = $1
       FOR UPDATE OF d, t`,
      [transaction.external_reference]
    );

    const deposit = result.rows[0];

    if (!deposit) {
      throw new Error("MATCHING_DEPOSIT_NOT_FOUND");
    }

    if (
(deposit.palpluss_transaction_id &&
        deposit.palpluss_transaction_id !== transaction.transaction_id) ||
      Number(deposit.amount_cents) !== amountCents ||
      Math.round(Number(deposit.transaction_amount) * 100) !== amountCents ||
      deposit.phone_number !== transaction.phone_number ||
      deposit.transaction_type !== "DEPOSIT" ||
      deposit.transaction_currency !== "KES" ||
      deposit.provider !== "PALPLUSS"
    ) {
      throw new Error("DEPOSIT_DETAILS_DO_NOT_MATCH");
    }
    if (!deposit.palpluss_transaction_id) {
  const linked = await client.query(
    `UPDATE palpluss_deposits
     SET palpluss_transaction_id = $1,
         updated_at = NOW()
     WHERE id = $2
       AND palpluss_transaction_id IS NULL
     RETURNING id`,
    [transaction.transaction_id, deposit.id]
  );

  if (linked.rowCount !== 1) {
    throw new Error("DEPOSIT_PROVIDER_ID_LINK_FAILED");
  }
}

    if (
      deposit.status === "SUCCEEDED" &&
      deposit.transaction_status === "SUCCEEDED"
    ) {
      await client.query("COMMIT");

      return {
        verified: true,
        alreadyProcessed: true,
        status: "SUCCEEDED"
      };
    }

    if (
      deposit.status !== "AWAITING_PAYMENT" ||
      deposit.transaction_status !== "PENDING"
    ) {
      throw new Error("DEPOSIT_NOT_IN_PROCESSABLE_STATE");
    }

    const existingLedger = await client.query(
      `SELECT id
       FROM real_funds_transactions
       WHERE idempotency_key = $1
       LIMIT 1`,
      [`PALPLUSS_DEPOSIT:${deposit.id}`]
    );

    if (existingLedger.rowCount !== 0) {
      throw new Error("EXISTING_DEPOSIT_LEDGER_REQUIRES_REVIEW");
    }

    await client.query(
      `INSERT INTO real_funds_wallets (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [deposit.user_id]
    );

    const walletResult = await client.query(
      `SELECT id, available_balance, reversal_due
       FROM real_funds_wallets
       WHERE user_id = $1
         AND currency = 'KES'
       FOR UPDATE`,
      [deposit.user_id]
    );

    if (walletResult.rowCount !== 1) {
      throw new Error("GENUINE_FUNDS_WALLET_NOT_FOUND");
    }

    const wallet = walletResult.rows[0];
    const availableBalance = Number(wallet.available_balance);
    const reversalDue = Number(wallet.reversal_due);

    const reversalDueCents = Math.round(reversalDue * 100);

    if (
      !Number.isFinite(availableBalance) ||
      availableBalance < 0 ||
      !Number.isFinite(reversalDue) ||
      reversalDue < 0 ||
      !Number.isSafeInteger(reversalDueCents) ||
      Math.abs(reversalDue * 100 - reversalDueCents) > 0.000001
    ) {
      throw new Error("INVALID_WALLET_BALANCE");
    }

    const appliedToReversal = Math.min(
      amountCents,
      reversalDueCents
    );

    const availableCredit = amountCents - appliedToReversal;
    const remainingReversal = reversalDueCents - appliedToReversal;

    const ledger = await client.query(
      `INSERT INTO real_funds_transactions (
         user_id,
         transaction_type,
         status,
         amount,
         currency,
         source_reference,
         idempotency_key,
         metadata
       )
       VALUES (
         $1,
         'DEPOSIT',
         'SUCCEEDED',
         $2,
         'KES',
         $3,
         $3,
         $4::jsonb
       )
       RETURNING id`,
      [
        deposit.user_id,
        amountCents / 100,
        `PALPLUSS_DEPOSIT:${deposit.id}`,
        JSON.stringify({
          provider: "PALPLUSS",
        providerTransactionId: transaction.transaction_id,
          verified: true,
          depositAmount: amountCents / 100,
          appliedToReversal: appliedToReversal / 100,
          availableCredit: availableCredit / 100,
          remainingReversalDue: remainingReversal / 100
        })
      ]
    );

    if (ledger.rowCount !== 1) {
      throw new Error("DEPOSIT_LEDGER_INSERT_FAILED");
    }

    const walletUpdate = await client.query(
      `UPDATE real_funds_wallets
       SET available_balance = available_balance + $1::numeric,
           reversal_due = $2::numeric,
           is_frozen = ($2::numeric > 0),
           updated_at = NOW()
       WHERE id = $3
         AND reversal_due = $4::numeric
       RETURNING id`,
      [
        availableCredit / 100,
        remainingReversal / 100,
        wallet.id,
        reversalDueCents / 100
      ]
    );

    if (walletUpdate.rowCount !== 1) {
      throw new Error("DEPOSIT_WALLET_CREDIT_FAILED");
    }

    const depositUpdate = await client.query(
      `UPDATE palpluss_deposits
       SET status = 'SUCCEEDED',
           updated_at = NOW()
       WHERE id = $1
         AND status = 'AWAITING_PAYMENT'
       RETURNING id`,
      [deposit.id]
    );

    const transactionUpdate = await client.query(
      `UPDATE real_money_transactions
       SET status = 'SUCCEEDED',
           updated_at = NOW()
       WHERE id = $1
         AND user_id = $2
         AND status = 'PENDING'
       RETURNING id`,
      [deposit.transaction_id, deposit.user_id]
    );

    if (
      depositUpdate.rowCount !== 1 ||
      transactionUpdate.rowCount !== 1
    ) {
      throw new Error("DEPOSIT_STATUS_UPDATE_FAILED");
    }

    await client.query("COMMIT");

    return {
      verified: true,
      walletCredited: true,
      status: "SUCCEEDED"
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
