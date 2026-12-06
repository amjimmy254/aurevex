import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";
import { getSelectedAccountMode } from "@/lib/account-mode";
import { createPalplussStkPush, validatePalplussStkPushInput } from "@/lib/palpluss";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TEST_PHONE = "254712654194";
const TEST_AMOUNT_KES = 1;

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Please sign in to run the test." }, { status: 401 });
  }

  const mode = await getSelectedAccountMode(userId);
  if (mode !== "REAL") {
    return NextResponse.json({ error: "Switch to REAL mode before running this test." }, { status: 403 });
  }

  const callbackUrl = process.env.PALPLUSS_CALLBACK_URL;
  const idempotencyKey = `aiptest_${userId.replace(/-/g, "")}`;
  const testReference = `AURT${userId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;

  try {
    validatePalplussStkPushInput({
      phone: TEST_PHONE,
      amount: TEST_AMOUNT_KES,
      idempotencyKey,
      accountReference: testReference,
      transactionDesc: "AITEST",
      callbackUrl,
    });
  } catch (error) {
    console.error("Predictor STK test configuration invalid:", error);
    return NextResponse.json({ error: "STK test is not configured correctly." }, { status: 503 });
  }

  const reservation = await db.query(
    `INSERT INTO public.ai_predictor_stk_smoke_tests (user_id, status)
     VALUES ($1, 'PENDING')
     ON CONFLICT (user_id) DO NOTHING
     RETURNING user_id`,
    [userId]
  );

  if (reservation.rowCount !== 1) {
    const existing = await db.query(
      `SELECT status, provider_status, requested_at
       FROM public.ai_predictor_stk_smoke_tests
       WHERE user_id = $1`,
      [userId]
    );
    return NextResponse.json({
      error: "The one-time STK test has already been attempted. No second prompt was sent.",
      test: existing.rows[0] ?? null,
    }, { status: 409 });
  }

  try {
    const stk = await createPalplussStkPush({
      phone: TEST_PHONE,
      amount: TEST_AMOUNT_KES,
      idempotencyKey,
      accountReference: "AIPTEST",
      transactionDesc: "AITEST",
      callbackUrl,
    });

    await db.query(
      `UPDATE public.ai_predictor_stk_smoke_tests
       SET status = 'SENT', provider_transaction_id = $1,
           provider_status = $2, updated_at = NOW()
       WHERE user_id = $3`,
      [stk.transactionId, stk.status ?? "PENDING", userId]
    );

    return NextResponse.json({
      success: true,
      status: "SENT",
      amountKES: TEST_AMOUNT_KES,
      phone: "0712654194",
      message: "PalPluss accepted the STK request. Check the phone for the prompt. Do not enter your PIN if you do not want to pay; cancel or ignore it. This test does not activate a subscription.",
    }, { status: 201 });
  } catch (error) {
    console.error("Predictor STK smoke test result uncertain:", error);
    await db.query(
      `UPDATE public.ai_predictor_stk_smoke_tests
       SET status = 'UNKNOWN', updated_at = NOW()
       WHERE user_id = $1`,
      [userId]
    );
    return NextResponse.json({
      error: "PalPluss did not confirm whether the prompt was sent. To prevent duplicate prompts, this one-time test is locked; check your phone before retrying.",
    }, { status: 202 });
  }
}
