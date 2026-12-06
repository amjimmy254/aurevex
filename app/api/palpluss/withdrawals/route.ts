import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";
import { normalizeKenyanPhone } from "@/lib/cyzora";
import { createPalplussB2cPayout, PalplussApiError } from "@/lib/palpluss";
import { getPalplussB2cWithdrawalBreakdown, PALPLUSS_B2C_FEE_SCHEDULE_VERSION } from "@/lib/palpluss-fees";

export const runtime = "nodejs";

const WITHDRAWAL_REQUESTS_ENABLED =
  process.env.PALPLUSS_WITHDRAWAL_REQUESTS_ENABLED === "true";

async function submitPalplussPayout(input: {
  userId: string;
  transactionId: string;
  phone: string;
  grossAmountKES: number;
  feeKES: number;
  netAmountKES: number;
  requestedAmountCents: number;
  unusedAmountKES: number;
  reference: string;
  idempotencyKey: string;
  callbackUrl: string;
}) {
  // Mark the withdrawal as PROCESSING before contacting PalPluss.
  const guard = await db.connect();

  try {
    await guard.query("BEGIN");

    // First lock the wallet.
    const walletLock = await guard.query(
      `SELECT id
       FROM real_funds_wallets
       WHERE user_id = $1
       FOR UPDATE`,
      [input.userId]
    );

    if (walletLock.rowCount !== 1) {
      throw new Error("PALPLUSS_PAYOUT_WALLET_NOT_FOUND");
    }

    // Lock the genuine-funds ledger record second.
    const ledgerLock = await guard.query(
      `SELECT status, metadata
       FROM real_funds_transactions
       WHERE id = $1
         AND user_id = $2
         AND transaction_type = 'WITHDRAWAL'
       FOR UPDATE`,
      [input.transactionId, input.userId]
    );

    const ledger = ledgerLock.rows[0];

    if (
      !ledger ||
      ledger.status !== "PENDING" ||
      ledger.metadata?.provider !== "PALPLUSS"
    ) {
      throw new Error("PALPLUSS_WITHDRAWAL_NOT_PENDING");
    }

    // Lock the PalPluss payout record third.
    const payoutLock = await guard.query(
      `SELECT id, status, payout_id, idempotency_key,
              amount_cents, fee_cents, net_amount_cents, requested_amount_cents
       FROM palpluss_withdrawals
       WHERE transaction_id = $1
         AND user_id = $2
       FOR UPDATE`,
      [input.transactionId, input.userId]
    );

  const payoutRecord = payoutLock.rows[0];

const payoutAmountsMatch =
  Number(payoutRecord?.amount_cents) === input.grossAmountKES * 100 &&
  Number(payoutRecord?.fee_cents) === input.feeKES * 100 &&
  Number(payoutRecord?.net_amount_cents) === input.netAmountKES * 100 &&
  Number(payoutRecord?.requested_amount_cents) === input.requestedAmountCents;

const safeNewSubmission =
  payoutRecord?.status === "PENDING" &&
  !payoutRecord.payout_id &&
  payoutRecord.idempotency_key === input.idempotencyKey &&
  payoutAmountsMatch;

const safeRetry =
  payoutRecord?.status === "PROCESSING" &&
  !payoutRecord.payout_id &&
  payoutRecord.idempotency_key === input.idempotencyKey &&
  payoutAmountsMatch &&
  ledger.metadata?.providerSubmissionStarted === true;

if (!safeNewSubmission && !safeRetry) {
  throw new Error("PALPLUSS_PAYOUT_NOT_SAFE_TO_SUBMIT");
}

const marked = await guard.query(
  `UPDATE palpluss_withdrawals
   SET status = 'PROCESSING',
       updated_at = NOW()
   WHERE transaction_id = $1
     AND user_id = $2
     AND idempotency_key = $3
     AND status IN ('PENDING', 'PROCESSING')
     AND payout_id IS NULL
   RETURNING id`,
  [input.transactionId, input.userId, input.idempotencyKey]
);

if (marked.rowCount !== 1) {
  throw new Error("PALPLUSS_PAYOUT_SUBMISSION_LOCK_FAILED");
}

    await guard.query(
      `UPDATE real_funds_transactions
       SET metadata = COALESCE(metadata, '{}'::jsonb)
         || $2::jsonb
       WHERE id = $1
         AND user_id = $3`,
      [
        input.transactionId,
        JSON.stringify({
          providerSubmissionStarted: true,
          provider: "PALPLUSS"
        }),
        input.userId
      ]
    );

    await guard.query("COMMIT");
  } catch (error) {
    await guard.query("ROLLBACK");
    throw error;
  } finally {
    guard.release();
  }
  const payout = await createPalplussB2cPayout({
    phone: input.phone,
    amount: input.netAmountKES,
    reference: input.reference,
    idempotencyKey: input.idempotencyKey,
    callbackUrl: input.callbackUrl
  });

  const client = await db.connect();
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;

    const updated = await client.query(
      `UPDATE palpluss_withdrawals
       SET payout_id = $1,
           status = 'PROCESSING',
           updated_at = NOW()
       WHERE transaction_id = $2
         AND user_id = $3
         AND status IN ('PENDING', 'PROCESSING')
         AND (payout_id IS NULL OR payout_id = $1)
       RETURNING payout_id, status`,
      [payout.transactionId, input.transactionId, input.userId]
    );

    let finalStatus = updated.rows[0]?.status;

    if (updated.rowCount !== 1) {
      const current = await client.query(
        `SELECT payout_id, status
         FROM palpluss_withdrawals
         WHERE transaction_id = $1
           AND user_id = $2
         FOR UPDATE`,
        [input.transactionId, input.userId]
      );

      if (
        !current.rows[0] ||
        current.rows[0].payout_id !== payout.transactionId
      ) {
        throw new Error("PALPLUSS_PAYOUT_RECORD_MISMATCH");
      }

      finalStatus = current.rows[0].status;
    }

    const ledgerUpdate = await client.query(
      `UPDATE real_funds_transactions
       SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb
       WHERE id = $1
         AND user_id = $3
         AND transaction_type = 'WITHDRAWAL'
       RETURNING id`,
      [
        input.transactionId,
        JSON.stringify({
          provider: "PALPLUSS",
          providerRequestAccepted: true,
          providerTransactionId: payout.transactionId,
          grossAmountKES: input.grossAmountKES,
          feeKES: input.feeKES,
          netAmountKES: input.netAmountKES,
          requestedAmountCents: input.requestedAmountCents,
          unusedAmountKES: input.unusedAmountKES,
          feeScheduleVersion: PALPLUSS_B2C_FEE_SCHEDULE_VERSION
        }),
        input.userId
      ]
    );

    if (ledgerUpdate.rowCount !== 1) {
      throw new Error("PALPLUSS_PAYOUT_LEDGER_UPDATE_FAILED");
    }

    await client.query("COMMIT");
    transactionOpen = false;

    return {
      payoutId: payout.transactionId,
      status: finalStatus ?? "PROCESSING"
    };
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK");
    }
    throw error;
  } finally {
    client.release();
  }
}

async function releaseRejectedPalplussWithdrawal(input: {
  userId: string;
  transactionId: string;
  grossAmountKES: number;
  providerCode: string;
  providerMessage: string;
}) {
  const client = await db.connect();
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;

    // Keep the wallet -> ledger -> payout lock order used by submission.
    const walletResult = await client.query(
      `SELECT id
       FROM real_funds_wallets
       WHERE user_id = $1
       FOR UPDATE`,
      [input.userId]
    );
    const wallet = walletResult.rows[0];
    if (!wallet) throw new Error("PALPLUSS_REJECTED_PAYOUT_WALLET_NOT_FOUND");

    const ledgerResult = await client.query(
      `SELECT id, status, amount, wallet_id
       FROM real_funds_transactions
       WHERE id = $1
         AND user_id = $2
         AND transaction_type = 'WITHDRAWAL'
       FOR UPDATE`,
      [input.transactionId, input.userId]
    );
    const ledger = ledgerResult.rows[0];
    if (!ledger || ledger.wallet_id !== wallet.id) {
      throw new Error("PALPLUSS_REJECTED_PAYOUT_LEDGER_NOT_FOUND");
    }

    const payoutResult = await client.query(
      `SELECT id, status, payout_id, amount_cents
       FROM palpluss_withdrawals
       WHERE transaction_id = $1
         AND user_id = $2
       FOR UPDATE`,
      [input.transactionId, input.userId]
    );
    const payout = payoutResult.rows[0];

    if (
      !payout ||
      payout.payout_id ||
      !["PENDING", "PROCESSING"].includes(payout.status) ||
      ledger.status !== "PENDING" ||
      Math.round(Number(ledger.amount) * 100) !== input.grossAmountKES * 100 ||
      Number(payout.amount_cents) !== input.grossAmountKES * 100
    ) {
      throw new Error("PALPLUSS_REJECTED_PAYOUT_STATE_MISMATCH");
    }

    const releaseExisting = await client.query(
      `SELECT id
       FROM real_funds_transactions
       WHERE transaction_type = 'WITHDRAWAL_RELEASE'
         AND metadata->>'originalWithdrawalId' = $1
       LIMIT 1
       FOR UPDATE`,
      [input.transactionId]
    );

    if (releaseExisting.rows[0]) {
      await client.query("COMMIT");
      transactionOpen = false;
      return;
    }

    const walletUpdate = await client.query(
      `UPDATE real_funds_wallets
       SET reserved_balance = reserved_balance - $1,
           available_balance = available_balance + $1,
           updated_at = NOW()
       WHERE id = $2
         AND reserved_balance >= $1
       RETURNING id`,
      [input.grossAmountKES, wallet.id]
    );
    if (walletUpdate.rowCount !== 1) {
      throw new Error("PALPLUSS_REJECTED_PAYOUT_RELEASE_FAILED");
    }

    const ledgerUpdate = await client.query(
      `UPDATE real_funds_transactions
       SET status = 'FAILED',
           metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
           updated_at = NOW()
       WHERE id = $1
         AND status = 'PENDING'
       RETURNING id`,
      [
        input.transactionId,
        JSON.stringify({
          payoutSent: false,
          providerSubmissionRejected: true,
          providerErrorCode: input.providerCode,
          providerErrorMessage: input.providerMessage,
          providerFeeCharged: false,
          releasedGrossAmountKES: input.grossAmountKES
        })
      ]
    );
    if (ledgerUpdate.rowCount !== 1) {
      throw new Error("PALPLUSS_REJECTED_PAYOUT_LEDGER_UPDATE_FAILED");
    }

    const payoutUpdate = await client.query(
      `UPDATE palpluss_withdrawals
       SET status = 'FAILED',
           failure_reason = $1,
           updated_at = NOW()
       WHERE id = $2
         AND payout_id IS NULL
         AND status IN ('PENDING', 'PROCESSING')
       RETURNING id`,
      [input.providerMessage.slice(0, 500), payout.id]
    );
    if (payoutUpdate.rowCount !== 1) {
      throw new Error("PALPLUSS_REJECTED_PAYOUT_STATUS_UPDATE_FAILED");
    }

    const releaseInsert = await client.query(
      `INSERT INTO real_funds_transactions (
         user_id, wallet_id, transaction_type, status, amount, currency,
         source_reference, idempotency_key, metadata
       )
       VALUES (
         $1, $2, 'WITHDRAWAL_RELEASE', 'SUCCEEDED', $3, 'KES',
         $4, $5, $6::jsonb
       )
       RETURNING id`,
      [
        input.userId,
        wallet.id,
        input.grossAmountKES,
        `PALPLUSS_WITHDRAWAL_RELEASE:${input.transactionId}`,
        `palwd_release_${input.transactionId}`,
        JSON.stringify({
          provider: "PALPLUSS",
          originalWithdrawalId: input.transactionId,
          providerSubmissionRejected: true,
          providerErrorCode: input.providerCode,
          providerFeeCharged: false
        })
      ]
    );
    if (releaseInsert.rowCount !== 1) {
      throw new Error("PALPLUSS_REJECTED_PAYOUT_RELEASE_LEDGER_FAILED");
    }

    await client.query("COMMIT");
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function POST(request: NextRequest) {
  return NextResponse.json(
    { error: "AUREVEX is operating in demo-only mode. Withdrawals are unavailable." },
    { status: 410, headers: { "Cache-Control": "no-store" } }
  );

  if (!WITHDRAWAL_REQUESTS_ENABLED) {
    return NextResponse.json(
      { error: "Withdrawal requests are disabled." },
      { status: 503 }
    );
  }

  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in." },
      { status: 401 }
    );
  }

  let body: Record<string, unknown>;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request body." },
      { status: 400 }
    );
  }

  const amount = body.amount;
  const phone = normalizeKenyanPhone(body.phone);
  const clientKey = body.idempotencyKey;

  if (
    typeof amount !== "number" ||
    !Number.isSafeInteger(amount) ||
    amount < 1000 ||
    amount % 100 !== 0
  ) {
    return NextResponse.json(
      { error: "Enter a whole KES amount of at least KES 10, in cents." },
      { status: 400 }
    );
  }

  let minimumWithdrawalKES: number;

  try {
    const rateResponse = await fetch(
      "https://open.er-api.com/v6/latest/KES",
      { cache: "no-store" }
    );

    const rateData = await rateResponse.json();
    const usdPerKes = Number(rateData?.rates?.USD);

    if (
      !rateResponse.ok ||
      rateData?.result !== "success" ||
      !Number.isFinite(usdPerKes) ||
      usdPerKes <= 0
    ) {
      throw new Error("Exchange rate unavailable");
    }

    minimumWithdrawalKES = Math.ceil(5 / usdPerKes);
  } catch {
    return NextResponse.json(
      { error: "Cannot verify the USD minimum right now. Please try again." },
      { status: 503 }
    );
  }

  if (amount < minimumWithdrawalKES * 100) {
    return NextResponse.json(
      { error: "Minimum withdrawal is $5 USD." },
      { status: 400 }
    );
  }
  if (!phone) {
    return NextResponse.json(
      { error: "Enter a valid Kenyan M-Pesa phone number." },
      { status: 400 }
    );
  }

  if (
    typeof clientKey !== "string" ||
    !/^[a-zA-Z0-9_-]{8,63}$/.test(clientKey)
  ) {
    return NextResponse.json(
      { error: "A valid idempotency key is required." },
      { status: 400 }
    );
  }

  const requestedAmountKES = amount / 100;
  let withdrawalBreakdown: ReturnType<typeof getPalplussB2cWithdrawalBreakdown>;
  try {
    withdrawalBreakdown = getPalplussB2cWithdrawalBreakdown(requestedAmountKES);
  } catch {
    return NextResponse.json(
      { error: "The withdrawal amount cannot cover the PalPluss fee and minimum payout." },
      { status: 400 }
    );
  }
  const { grossAmountKES, feeKES, netPayoutKES, unusedAmountKES } = withdrawalBreakdown;
  const amountKES = grossAmountKES;
  const idempotencyKey = `palwd_${userId}_${clientKey}`;
  const sourceReference = `PALPLUSS_WITHDRAWAL:${userId}:${clientKey}`;
const callbackUrl = process.env.PALPLUSS_CALLBACK_URL;

if (
  !callbackUrl ||
  !callbackUrl.startsWith("https://") ||
  !callbackUrl.endsWith("/api/palpluss/webhook")
) {
  return NextResponse.json(
    { error: "PalPluss callback URL is not configured correctly." },
    { status: 500 }
  );
}

  const client = await db.connect();
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;

    await client.query(
      `INSERT INTO real_funds_wallets (user_id)
       VALUES ($1)
       ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );

    const walletResult = await client.query(
      `SELECT
         id,
         user_id,
         currency,
         available_balance,
         reserved_balance,
         is_frozen,
         reversal_due
       FROM real_funds_wallets
       WHERE user_id = $1
       FOR UPDATE`,
      [userId]
    );

    const wallet = walletResult.rows[0];

    if (!wallet || wallet.currency !== "KES") {
      throw new Error("GENUINE_FUNDS_WALLET_NOT_FOUND");
    }

    const existing = await client.query(
      `SELECT
         t.id,
         t.user_id,
         t.transaction_type,
         t.status,
         t.amount,
         t.currency,
         t.metadata,
         (
           SELECT w.status
           FROM palpluss_withdrawals w
           WHERE w.transaction_id = t.id
           LIMIT 1
         ) AS payout_status,
         (
           SELECT w.payout_id
           FROM palpluss_withdrawals w
           WHERE w.transaction_id = t.id
           LIMIT 1
         ) AS payout_id,
         (
           SELECT w.amount_cents FROM palpluss_withdrawals w
           WHERE w.transaction_id = t.id LIMIT 1
         ) AS payout_amount_cents,
         (
           SELECT w.fee_cents FROM palpluss_withdrawals w
           WHERE w.transaction_id = t.id LIMIT 1
         ) AS fee_cents,
         (
           SELECT w.net_amount_cents FROM palpluss_withdrawals w
           WHERE w.transaction_id = t.id LIMIT 1
         ) AS net_amount_cents,
         (
           SELECT w.requested_amount_cents FROM palpluss_withdrawals w
           WHERE w.transaction_id = t.id LIMIT 1
         ) AS requested_amount_cents
       FROM real_funds_transactions t
       WHERE t.idempotency_key = $1
       FOR UPDATE OF t`,
      [idempotencyKey]
    );

    if (existing.rows[0]) {
      const previous = existing.rows[0];

      const metadata =
        previous.metadata && typeof previous.metadata === "object"
          ? previous.metadata as Record<string, unknown>
          : {};

      const legacyFeeRecord =
        previous.fee_cents == null || previous.net_amount_cents == null;
      const expectedStoredGross = legacyFeeRecord
        ? requestedAmountKES
        : grossAmountKES;

      if (
        previous.user_id !== userId ||
        previous.transaction_type !== "WITHDRAWAL" ||
        previous.currency !== "KES" ||
        Number(previous.amount) !== expectedStoredGross ||
        metadata.phone !== phone ||
        (!legacyFeeRecord && Number(previous.requested_amount_cents) !== amount)
      ) {
        await client.query("ROLLBACK");
        transactionOpen = false;

        return NextResponse.json(
          { error: "This request key was already used with different details." },
          { status: 409 }
        );
      }

      const previousStatus =
        previous.payout_status ?? previous.status;

      if (
        previous.payout_id ||
        !["PENDING", "PROCESSING"].includes(previousStatus)
      ) {
        await client.query("COMMIT");
        transactionOpen = false;

        return NextResponse.json({
          success: true,
          withdrawalId: previous.id,
          status: previousStatus,
          payoutId: previous.payout_id ?? null,
          amount: expectedStoredGross,
          requestedAmount: requestedAmountKES,
          fee: previous.fee_cents == null ? null : Number(previous.fee_cents) / 100,
          netPayout: previous.net_amount_cents == null ? null : Number(previous.net_amount_cents) / 100,
          unusedAmount: previous.requested_amount_cents == null
            ? 0
            : (Number(previous.requested_amount_cents) - Number(previous.amount) * 100) / 100,
          currency: "KES",
          payoutSent: Boolean(previous.payout_id),
          message: previous.payout_id
            ? "Existing PalPluss payout found."
            : "This withdrawal is already in a final or non-retryable state."
        });
      }

      if (legacyFeeRecord) {
        await client.query("COMMIT");
        transactionOpen = false;
        return NextResponse.json(
          {
            success: true,
            withdrawalId: previous.id,
            status: previousStatus,
            payoutId: previous.payout_id ?? null,
            amount: expectedStoredGross,
            requestedAmount: requestedAmountKES,
            fee: null,
            netPayout: null,
            unusedAmount: 0,
            currency: "KES",
            payoutSent: Boolean(previous.payout_id),
            message: "This older withdrawal has no saved fee breakdown. It remains pending reconciliation; no duplicate payout was submitted."
          },
          { status: 202 }
        );
      }

      if (
        Number(previous.payout_amount_cents) !== grossAmountKES * 100 ||
        Number(previous.fee_cents) !== feeKES * 100 ||
        Number(previous.net_amount_cents) !== netPayoutKES * 100 ||
        Number(previous.requested_amount_cents) !== amount
      ) {
        await client.query("ROLLBACK");
        transactionOpen = false;
        return NextResponse.json(
          { error: "This request key was created with a different withdrawal fee calculation." },
          { status: 409 }
        );
      }

      await client.query("COMMIT");
      transactionOpen = false;

      try {
        const payout = await submitPalplussPayout({
          userId,
          transactionId: previous.id,
          phone,
          grossAmountKES,
          feeKES,
          netAmountKES: netPayoutKES,
          requestedAmountCents: amount,
          unusedAmountKES,
          reference: sourceReference,
          idempotencyKey,
          callbackUrl
        });

        return NextResponse.json({
          success: true,
          withdrawalId: previous.id,
          status: payout.status,
          payoutId: payout.payoutId,
          amount: grossAmountKES,
          requestedAmount: requestedAmountKES,
          fee: feeKES,
          netPayout: netPayoutKES,
          unusedAmount: unusedAmountKES,
          currency: "KES",
          payoutSent: true,
          message: "PalPluss payout request accepted. Awaiting provider confirmation."
        });
      } catch (error) {
        console.error(
          "PalPluss payout retry requires reconciliation:",
          error
        );

        return NextResponse.json(
          {
            success: true,
            withdrawalId: previous.id,
            status: previousStatus,
            payoutId: null,
            amount: amountKES,
            currency: "KES",
            payoutSent: false,
            message: "Withdrawal remains pending. Provider payout status needs confirmation."
          },
          { status: 202 }
        );
      }
    }

    if (wallet.is_frozen === true || Number(wallet.reversal_due) > 0) {
      await client.query("ROLLBACK");
      transactionOpen = false;

      return NextResponse.json(
        {
          error: "Withdrawals are blocked while your wallet has an outstanding reversal."
        },
        { status: 403 }
      );
    }

    const reserveResult = await client.query(
      `UPDATE real_funds_wallets
       SET available_balance = available_balance - $1,
           reserved_balance = reserved_balance + $1,
           updated_at = NOW()
       WHERE id = $2
         AND currency = 'KES'
         AND available_balance >= $1
       RETURNING id`,
      [amountKES, wallet.id]
    );

    if (reserveResult.rowCount !== 1) {
      await client.query("ROLLBACK");
      transactionOpen = false;

      return NextResponse.json(
        { error: "Insufficient genuine-funds balance." },
        { status: 400 }
      );
    }

    const ledgerResult = await client.query(
  `INSERT INTO real_funds_transactions (
     user_id,
     wallet_id,
     transaction_type,
     status,
     amount,
     currency,
     source_reference,
     idempotency_key,
     metadata
   )
   VALUES ($1, $2, 'WITHDRAWAL', 'PENDING', $3, 'KES', $4, $5, $6::jsonb)
   RETURNING id`,
  [
    userId,
    wallet.id,
    amountKES,
    sourceReference,
    idempotencyKey,
    JSON.stringify({
      provider: "PALPLUSS",
      phone,
      amountCents: amountKES * 100,
      requestedAmountCents: amount,
      grossAmountKES,
      feeKES,
      netPayoutKES,
      feeScheduleVersion: PALPLUSS_B2C_FEE_SCHEDULE_VERSION,
      mode: "palpluss_b2c",
      payoutSent: false
    })
  ]
);
    if (ledgerResult.rowCount !== 1) {
      throw new Error("GENUINE_FUNDS_WITHDRAWAL_LEDGER_FAILED");
    }

    await client.query(
      `INSERT INTO palpluss_withdrawals (
         user_id,
         transaction_id,
         idempotency_key,
         destination_phone,
         amount_cents,
         fee_cents,
         net_amount_cents,
         requested_amount_cents,
         status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'PENDING')`,
      [
        userId,
        ledgerResult.rows[0].id,
        idempotencyKey,
        phone,
        amountKES * 100,
        feeKES * 100,
        netPayoutKES * 100,
        amount
      ]
    );

    await client.query("COMMIT");
    transactionOpen = false;

    const withdrawalId = ledgerResult.rows[0].id;

    try {
      const payout = await submitPalplussPayout({
        userId,
        transactionId: withdrawalId,
        phone,
        grossAmountKES,
        feeKES,
        netAmountKES: netPayoutKES,
        requestedAmountCents: amount,
        unusedAmountKES,
        reference: sourceReference,
        idempotencyKey,
        callbackUrl
      });

      return NextResponse.json(
        {
          success: true,
          withdrawalId,
          status: payout.status,
          payoutId: payout.payoutId,
          amount: grossAmountKES,
          requestedAmount: requestedAmountKES,
          fee: feeKES,
          netPayout: netPayoutKES,
          unusedAmount: unusedAmountKES,
          currency: "KES",
          payoutSent: true,
          message: "PalPluss payout request accepted. Awaiting provider confirmation."
        },
        { status: 201 }
      );
    } catch (error) {
      console.error(
        "PalPluss payout submission requires reconciliation:",
        error
      );

      if (error instanceof PalplussApiError && (!error.retryable || error.status === 429)) {
        try {
          await releaseRejectedPalplussWithdrawal({
            userId,
            transactionId: withdrawalId,
            grossAmountKES,
            providerCode: error.code,
            providerMessage: error.message
          });

          return NextResponse.json({
            success: true,
            withdrawalId,
            status: "FAILED",
            payoutId: null,
            amount: grossAmountKES,
            requestedAmount: requestedAmountKES,
            fee: 0,
            netPayout: grossAmountKES,
            unusedAmount: unusedAmountKES,
            currency: "KES",
            payoutSent: false,
            feeCharged: false,
            message: "PalPluss rejected the payout before processing. The full withdrawal amount has been returned to your wallet."
          });
        } catch (releaseError) {
          console.error("Rejected PalPluss payout release requires review:", releaseError);
        }
      }

      return NextResponse.json(
        {
          success: true,
          withdrawalId,
          status: "PENDING",
          payoutId: null,
          amount: grossAmountKES,
          requestedAmount: requestedAmountKES,
          fee: feeKES,
          netPayout: netPayoutKES,
          unusedAmount: unusedAmountKES,
          currency: "KES",
          payoutSent: false,
          message: "Withdrawal recorded. Provider payout status needs confirmation."
        },
        { status: 202 }
      );
    }
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK");
    }

    console.error(
      "PalPluss genuine-funds withdrawal request failed:",
      error
    );

    return NextResponse.json(
      { error: "Could not create the withdrawal request." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
