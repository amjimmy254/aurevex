import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";
import { getSelectedAccountMode } from "@/lib/account-mode";
import { normalizeKenyanPhone } from "@/lib/cyzora";
import { createPalplussStkPush, validatePalplussStkPushInput } from "@/lib/palpluss";
import { AI_PREDICTOR_PLANS, type AiPredictorPlan } from "@/lib/ai-predictor";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  if (process.env.AI_PREDICTOR_PAYMENTS_ENABLED !== "true") {
    return NextResponse.json({ error: "M-Pesa payments are currently unavailable." }, { status: 503 });
  }
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const selectedMode = await getSelectedAccountMode(userId);
  if (selectedMode !== "REAL" || body.mode !== "REAL") {
    return NextResponse.json({ error: "AI Predictor is available in REAL mode only." }, { status: 403 });
  }
  const phone = normalizeKenyanPhone(body.phone);
  const plan = body.plan;
  if (typeof plan !== "string" || !Object.prototype.hasOwnProperty.call(AI_PREDICTOR_PLANS, plan)) {
    return NextResponse.json({ error: "Choose a valid subscription plan." }, { status: 400 });
  }
  const selectedPlan = AI_PREDICTOR_PLANS[plan as AiPredictorPlan];
  const key = body.idempotencyKey;
  if (!phone) return NextResponse.json({ error: "Enter a valid Kenyan M-Pesa number." }, { status: 400 });
  if (typeof key !== "string" || !/^[a-zA-Z0-9_-]{8,79}$/.test(key)) {
    return NextResponse.json({ error: "Invalid payment request key." }, { status: 400 });
  }
  let amountKES: number;
  try {
    const rateResponse = await fetch("https://open.er-api.com/v6/latest/USD", { cache: "no-store" });
    const rateData = await rateResponse.json();
    const kesPerUsd = Number(rateData?.rates?.KES);
    if (!rateResponse.ok || rateData?.result !== "success" || !Number.isFinite(kesPerUsd) || kesPerUsd <= 0) throw new Error("Rate unavailable");
    amountKES = Math.ceil(selectedPlan.priceUsd * kesPerUsd);
  } catch {
    return NextResponse.json({ error: "Exchange rate unavailable. Try again later." }, { status: 503 });
  }
  const idempotencyKey = `aip_${userId}_${key}`;
  const reference = `AIP${randomUUID().replace(/-/g, "").slice(0, 9).toUpperCase()}`;
  const paymentId = randomUUID();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const prior = await client.query(
      `SELECT reference, status FROM public.ai_predictor_payments WHERE idempotency_key = $1 FOR UPDATE`,
      [idempotencyKey]
    );
    if (prior.rows[0]) {
      await client.query("COMMIT");
      return NextResponse.json({ reference: prior.rows[0].reference, status: prior.rows[0].status, message: "This payment request already exists. Check its status before retrying." }, { status: 202 });
    }
    validatePalplussStkPushInput({
      phone, amount: amountKES, idempotencyKey, accountReference: reference,
      transactionDesc: plan === "monthly" ? "AIMONTHLY" : "AIWEEKLY", callbackUrl: process.env.PALPLUSS_CALLBACK_URL
    });
    await client.query(
      `INSERT INTO public.ai_predictor_payments
        (id, user_id, reference, phone_number, amount_kes, access_days, plan, status, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'PENDING',$8)`,
      [paymentId, userId, reference, phone, amountKES, selectedPlan.accessDays, plan, idempotencyKey]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("AI Predictor payment record failed:", error);
    return NextResponse.json({ error: "Could not prepare payment." }, { status: 503 });
  } finally {
    client.release();
  }
  try {
    const stk = await createPalplussStkPush({
      phone, amount: amountKES, idempotencyKey, accountReference: reference,
      transactionDesc: plan === "monthly" ? "AIMONTHLY" : "AIWEEKLY", callbackUrl: process.env.PALPLUSS_CALLBACK_URL
    });
    await db.query(
      `UPDATE public.ai_predictor_payments SET provider_transaction_id = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3`,
      [stk.transactionId, paymentId, userId]
    );
    return NextResponse.json({
      success: true, reference, amountKES, currency: "KES",
      message: "M-Pesa prompt sent. Access starts only after PalPluss verifies payment."
    }, { status: 201 });
  } catch (error) {
    console.error("AI Predictor checkout provider error:", error);
    return NextResponse.json({ error: "Payment request status is being checked. Do not submit another payment yet." }, { status: 202 });
  }
}
