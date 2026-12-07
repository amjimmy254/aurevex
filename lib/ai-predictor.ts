import { db } from "@/lib/db";

export const AI_PREDICTOR_PLANS = {
  weekly: { priceUsd: 10, accessDays: 7 },
  monthly: { priceUsd: 30, accessDays: 30 },
} as const;
export type AiPredictorPlan = keyof typeof AI_PREDICTOR_PLANS;

export async function isAurevexPremiumOwner(userId: string) {
  const result = await db.query(
    `SELECT 1 FROM app_users
     WHERE id = $1 AND LOWER(email) = 'jimmy@gmail.com'
     LIMIT 1`,
    [userId]
  );
  return result.rows.length > 0;
}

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
      `SELECT id, user_id, reference, phone_number, amount_kes, access_days, status,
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
           VALUES ($1, NOW(), NOW() + ($3 * INTERVAL '1 day'), $2, NOW())
           ON CONFLICT (user_id) DO UPDATE SET
             starts_at = CASE
               WHEN ai_predictor_subscriptions.expires_at > NOW()
               THEN ai_predictor_subscriptions.starts_at ELSE NOW() END,
             expires_at = GREATEST(ai_predictor_subscriptions.expires_at, NOW())
                          + (EXCLUDED.expires_at - EXCLUDED.starts_at),
             last_payment_id = EXCLUDED.last_payment_id,
             updated_at = NOW()`,
          [payment.user_id, payment.id, Number(payment.access_days)]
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

export async function buildAiPrediction(asset: string, personalized = false) {
  const result = await db.query(
    `SELECT m.digit, m.recorded_at
     FROM public.market_round_movements m
     JOIN public.market_rounds r ON r.id = m.round_id
     WHERE r.asset = $1 AND r.status IN ('ACTIVE','SETTLED')
     ORDER BY m.recorded_at DESC
     LIMIT 300`,
    [asset]
  );
  const digits = result.rows
    .reverse()
    .map((row: { digit: number }) => Number(row.digit))
    .filter((digit: number) => Number.isInteger(digit) && digit >= 0 && digit <= 9);

  if (digits.length < 20) {
    return {
      asset,
      ready: false,
      sampleSize: digits.length,
      message: "At least 20 recorded outcomes are needed to calculate a meaningful historical accuracy level."
    };
  }

  const counts = Array(10).fill(0);
  const recentCounts = Array(10).fill(0);
  digits.forEach((digit: number) => { counts[digit]++; });
  digits.slice(-50).forEach((digit: number) => { recentCounts[digit]++; });

  // Walk-forward backtest: each prediction sees only prior outcomes.
  // Jimmy's account uses exponential recency weights; other accounts retain
  // the existing unweighted historical-frequency method.
  const scores = { digit: 0, evenOdd: 0, overUnder: 0 };
  let tested = 0;
  for (let i = 20; i < digits.length; i++) {
    const history = digits.slice(Math.max(0, i - 50), i);
    const digitScores = Array(10).fill(0);
    let evenScore = 0;
    let overScore = 0;
    let totalScore = 0;
    history.forEach((digit: number, index: number) => {
      const age = history.length - 1 - index;
      const weight = personalized ? Math.exp(-age / 15) : 1;
      digitScores[digit] += weight;
      totalScore += weight;
      if (digit % 2 === 0) evenScore += weight;
      if (digit >= 5) overScore += weight;
    });
    const digitPrediction = digitScores.indexOf(Math.max(...digitScores));
    const parityPrediction = evenScore >= totalScore / 2 ? "EVEN" : "ODD";
    const overUnderPrediction = overScore >= totalScore / 2 ? "OVER" : "UNDER";
    const actual = digits[i];
    if (digitPrediction === actual) scores.digit++;
    if ((actual % 2 === 0 ? "EVEN" : "ODD") === parityPrediction) scores.evenOdd++;
    if ((actual >= 5 ? "OVER" : "UNDER") === overUnderPrediction) scores.overUnder++;
    tested++;
  }

  const recentTotal = Math.min(50, digits.length);
  const latestDigit = digits[digits.length - 1];
  const sorted = counts.map((count: number, digit: number) => ({
    digit, count, recent: recentCounts[digit]
  })).sort((a: any, b: any) => (b.recent - a.recent) || (b.count - a.count));

  const recentWindow = digits.slice(-50);
  const weightedCounts = Array(10).fill(0);
  let weightedEven = 0;
  let weightedOver = 0;
  let totalWeight = 0;
  recentWindow.forEach((digit: number, index: number) => {
    const age = recentWindow.length - 1 - index;
    const weight = personalized ? Math.exp(-age / 15) : 1;
    weightedCounts[digit] += weight;
    totalWeight += weight;
    if (digit % 2 === 0) weightedEven += weight;
    if (digit >= 5) weightedOver += weight;
  });

  const chosenDigit = personalized
    ? weightedCounts.indexOf(Math.max(...weightedCounts))
    : sorted[0].digit;
  const evenShare = weightedEven / totalWeight;
  const overShare = weightedOver / totalWeight;
  const parity = evenShare >= 0.5 ? "EVEN" : "ODD";
  const overUnder = overShare >= 0.5 ? "OVER (5–9)" : "UNDER (0–4)";
  const signalStrength = (share: number) =>
    Number((Math.max(share, 1 - share) * 100).toFixed(1));
  const digitSignal = Number((weightedCounts[chosenDigit] / totalWeight * 100).toFixed(1));
  const lastFive = digits.slice(-5);
  const streak = lastFive.every((digit: number) => digit % 2 === latestDigit % 2);
  const accuracy = (correct: number) =>
    Number((correct / Math.max(1, tested) * 100).toFixed(1));

  return {
    asset,
    ready: true,
    sampleSize: digits.length,
    latestDigit,
    testedPredictions: tested,
    analysisMode: personalized ? "PERSONALIZED_RECENCY_WEIGHTED" : "STANDARD_HISTORICAL",
    targetAccuracy: 60,
    digit: {
      prediction: chosenDigit,
      recentFrequency: Number((recentCounts[chosenDigit] / recentTotal * 100).toFixed(1)),
      ...(personalized ? { signalStrength: digitSignal } : {}),
      accuracy: accuracy(scores.digit)
    },
    evenOdd: {
      prediction: parity,
      recentFrequency: Number((Math.max(evenShare, 1 - evenShare) * 100).toFixed(1)),
      ...(personalized ? { signalStrength: signalStrength(evenShare) } : {}),
      accuracy: accuracy(scores.evenOdd)
    },
    overUnder: {
      prediction: overUnder,
      recentFrequency: Number((Math.max(overShare, 1 - overShare) * 100).toFixed(1)),
      ...(personalized ? { signalStrength: signalStrength(overShare) } : {}),
      accuracy: accuracy(scores.overUnder)
    },
    counts: counts.map((count: number, digit: number) => ({
      digit, count, percentage: Number((count / digits.length * 100).toFixed(1))
    })),
    recentDigits: digits.slice(-20).reverse(),
    recentParityStreak: streak,
    disclaimer: "Accuracy is measured by testing past predictions against later recorded outcomes using a walk-forward backtest. Signal strength describes how concentrated recent historical data is; it is not the probability of the next trade winning."
  };
}
