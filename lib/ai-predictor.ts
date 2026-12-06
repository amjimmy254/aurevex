import { db } from "@/lib/db";

export const AI_PREDICTOR_WEEKLY_PRICE_USD = 20;
export const AI_PREDICTOR_ACCESS_DAYS = 7;

export async function getActivePredictorSubscription(userId: string) {
  const result = await db.query(
    `SELECT starts_at, expires_at
     FROM public.ai_predictor_subscriptions
     WHERE user_id = $1 AND expires_at > NOW()
     LIMIT 1`,
    [userId]
  );
  return result.rows[0] ?? null;
}

export async function reconcileAiPredictorPayment(verified: {
  transaction_id: string;
  external_reference: string | null;
  amount: number;
  currency: string;
  phone_number: string;
  status: string;
  mpesa_receipt?: string | null;
}) {
  const reference = verified.external_reference;
  if (!reference || !/^AIP[A-Z0-9]{9}$/.test(reference)) {
    throw new Error("Invalid AI Predictor payment reference.");
  }

  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const paymentResult = await client.query(
      `SELECT id, user_id, reference, phone_number, amount_kes, status,
              provider_transaction_id
       FROM public.ai_predictor_payments
       WHERE reference = $1
       FOR UPDATE`,
      [reference]
    );
    const payment = paymentResult.rows[0];
    if (!payment) throw new Error("AI Predictor payment not found.");
    if (
      Number(payment.amount_kes) !== Number(verified.amount) ||
      payment.phone_number !== verified.phone_number ||
      verified.currency !== "KES"
    ) throw new Error("AI Predictor payment details do not match.");

    if (payment.provider_transaction_id &&
        payment.provider_transaction_id !== verified.transaction_id) {
      throw new Error("AI Predictor provider transaction mismatch.");
    }

    if (verified.status === "SUCCESS") {
      if (payment.status !== "SUCCEEDED") {
        await client.query(
          `UPDATE public.ai_predictor_payments
           SET status = 'SUCCEEDED', provider_transaction_id = $1,
               mpesa_receipt = $2, updated_at = NOW()
           WHERE id = $3`,
          [verified.transaction_id, verified.mpesa_receipt ?? null, payment.id]
        );
        await client.query(
          `INSERT INTO public.ai_predictor_subscriptions
             (user_id, starts_at, expires_at, last_payment_id, updated_at)
           VALUES ($1, NOW(), NOW() + INTERVAL '7 days', $2, NOW())
           ON CONFLICT (user_id) DO UPDATE SET
             starts_at = CASE
               WHEN ai_predictor_subscriptions.expires_at > NOW()
               THEN ai_predictor_subscriptions.starts_at ELSE NOW() END,
             expires_at = GREATEST(ai_predictor_subscriptions.expires_at, NOW())
                          + INTERVAL '7 days',
             last_payment_id = EXCLUDED.last_payment_id,
             updated_at = NOW()`,
          [payment.user_id, payment.id]
        );
      }
    } else if (["FAILED", "CANCELLED", "EXPIRED"].includes(verified.status)) {
      await client.query(
        `UPDATE public.ai_predictor_payments
         SET status = 'FAILED', provider_transaction_id = COALESCE(provider_transaction_id, $1),
             updated_at = NOW()
         WHERE id = $2 AND status = 'PENDING'`,
        [verified.transaction_id, payment.id]
      );
    } else {
      await client.query("COMMIT");
      return { received: true, processing: true };
    }
    await client.query("COMMIT");
    return { received: true, verified: true, subscriptionUpdated: verified.status === "SUCCESS" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function buildAiPrediction(asset: string) {
  const result = await db.query(
    `SELECT m.digit, m.recorded_at
     FROM public.market_round_movements m
     JOIN public.market_rounds r ON r.id = m.round_id
     WHERE r.asset = $1 AND r.status IN ('ACTIVE','SETTLED')
     ORDER BY m.recorded_at DESC
     LIMIT 300`,
    [asset]
  );
  const digits = result.rows.reverse().map((row: {digit: number}) => Number(row.digit));
  if (digits.length < 20) {
    return { asset, ready: false, sampleSize: digits.length, message: "At least 20 recorded outcomes are needed before analysis." };
  }

  const counts = Array(10).fill(0);
  const recentCounts = Array(10).fill(0);
  digits.forEach((digit: number) => { if (digit >= 0 && digit <= 9) counts[digit]++; });
  digits.slice(-50).forEach((digit: number) => { if (digit >= 0 && digit <= 9) recentCounts[digit]++; });
  const latestDigit = digits[digits.length - 1];
  const lastFive = digits.slice(-5);
  const parityCounts = { EVEN: recentCounts.filter((_: number, i: number) => i % 2 === 0).reduce((a: number,b: number)=>a+b,0), ODD: recentCounts.filter((_: number, i: number) => i % 2 === 1).reduce((a: number,b: number)=>a+b,0) };
  const sorted = counts.map((count: number, digit: number) => ({ digit, count, recent: recentCounts[digit] }))
    .sort((a: any,b: any) => (b.recent - a.recent) || (b.count - a.count));
  const digitTotal = digits.length;
  const recentTotal = Math.min(50, digitTotal);
  const top = sorted[0];
  const evenShare = parityCounts.EVEN / recentTotal;
  const parity = evenShare >= 0.5 ? "EVEN" : "ODD";
  const parityShare = Math.max(evenShare, 1 - evenShare);
  const overCount = recentCounts.slice(5).reduce((a: number,b: number)=>a+b,0);
  const underCount = recentCounts.slice(0,5).reduce((a: number,b: number)=>a+b,0);
  const overUnder = overCount >= underCount ? "OVER (5–9)" : "UNDER (0–4)";
  const overUnderShare = Math.max(overCount, underCount) / recentTotal;
  const streak = lastFive.every((digit: number) => digit % 2 === latestDigit % 2);
  const digitFrequency = Number((top.recent / recentTotal * 100).toFixed(1));
  return {
    asset, ready: true, sampleSize: digitTotal, latestDigit,
    digit: { prediction: top.digit, observedFrequency: digitFrequency },
    evenOdd: { prediction: parity, observedFrequency: Number((parityShare * 100).toFixed(1)) },
    overUnder: { prediction: overUnder, observedFrequency: Number((overUnderShare * 100).toFixed(1)) },
    counts: counts.map((count: number, digit: number) => ({ digit, count, percentage: Number((count / digitTotal * 100).toFixed(1)) })),
    recentDigits: digits.slice(-20).reverse(),
    recentParityStreak: streak,
    disclaimer: "Historical frequencies are descriptive, not reliable forecasts. AUREVEX outcomes may be random; these percentages are not win probabilities."
  };
}
