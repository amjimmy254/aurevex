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
    \`SELECT m.digit, m.recorded_at
     FROM public.market_round_movements m
     JOIN public.market_rounds r ON r.id = m.round_id
     WHERE r.asset = $1 AND r.status IN ('ACTIVE','SETTLED')
     ORDER BY m.recorded_at DESC, m.round_id DESC, m.movement_index DESC
     LIMIT $2\`,
    [asset, personalized ? 2500 : 300]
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

  // Keep the existing standard analysis unchanged for non-owner subscribers.
  if (!personalized) {
    const scores = { digit: 0, evenOdd: 0, overUnder: 0 };
    let tested = 0;
    for (let i = 20; i < digits.length; i++) {
      const history = digits.slice(Math.max(0, i - 50), i);
      const digitScores = Array(10).fill(0);
      let evenScore = 0;
      let overScore = 0;
      history.forEach((digit: number) => {
        digitScores[digit]++;
        if (digit % 2 === 0) evenScore++;
        if (digit >= 5) overScore++;
      });
      const digitPrediction = digitScores.indexOf(Math.max(...digitScores));
      const parityPrediction = evenScore >= history.length / 2 ? "EVEN" : "ODD";
      const overUnderPrediction = overScore >= history.length / 2 ? "OVER" : "UNDER";
      const actual = digits[i];
      if (digitPrediction === actual) scores.digit++;
      if ((actual % 2 === 0 ? "EVEN" : "ODD") === parityPrediction) scores.evenOdd++;
      if ((actual >= 5 ? "OVER" : "UNDER") === overUnderPrediction) scores.overUnder++;
      tested++;
    }
    const total = Math.min(50, digits.length);
    const sorted = counts.map((count: number, digit: number) => ({
      digit, count, recent: recentCounts[digit]
    })).sort((a: any, b: any) => (b.recent - a.recent) || (b.count - a.count));
    const window = digits.slice(-50);
    const evenShare = window.filter((digit: number) => digit % 2 === 0).length / window.length;
    const overShare = window.filter((digit: number) => digit >= 5).length / window.length;
    const accuracy = (correct: number) => Number((correct / Math.max(1, tested) * 100).toFixed(1));
    return {
      asset, ready: true, sampleSize: digits.length, latestDigit: digits[digits.length - 1],
      testedPredictions: tested, analysisMode: "STANDARD_HISTORICAL", targetAccuracy: 60,
      digit: { prediction: sorted[0].digit, recentFrequency: Number((recentCounts[sorted[0].digit] / total * 100).toFixed(1)), accuracy: accuracy(scores.digit) },
      evenOdd: { prediction: evenShare >= 0.5 ? "EVEN" : "ODD", recentFrequency: Number((Math.max(evenShare, 1 - evenShare) * 100).toFixed(1)), accuracy: accuracy(scores.evenOdd) },
      overUnder: { prediction: overShare >= 0.5 ? "OVER (5–9)" : "UNDER (0–4)", recentFrequency: Number((Math.max(overShare, 1 - overShare) * 100).toFixed(1)), accuracy: accuracy(scores.overUnder) },
      counts: counts.map((count: number, digit: number) => ({ digit, count, percentage: Number((count / digits.length * 100).toFixed(1)) })),
      recentDigits: digits.slice(-20).reverse(),
      recentParityStreak: digits.slice(-5).every((digit: number) => digit % 2 === digits[digits.length - 1] % 2),
      disclaimer: "Historical accuracy is measured out of sample using walk-forward testing. Past patterns do not guarantee the next outcome."
    };
  }

  type Target = "digit" | "evenOdd" | "overUnder";
  type Model = { window: number; transitionWeight: number; accuracy: number; correct: number; tested: number };
  const candidateWindows = [20, 50, 100, 200, 500].filter((size) => size < digits.length);
  const holdoutStart = Math.max(20, digits.length - 250);
  const targets: Target[] = ["digit", "evenOdd", "overUnder"];

  function distribution(history: number[], transitionWeight: number) {
    const size = history.length;
    const frequency = Array(10).fill(0);
    const transitions = Array(10).fill(0);
    let transitionMatches = 0;
    let totalWeight = 0;
    history.forEach((digit, index) => {
      const age = size - 1 - index;
      const weight = Math.pow(0.5, age / Math.max(10, size / 2));
      frequency[digit] += weight;
      totalWeight += weight;
      if (index > 0 && history[index - 1] === history[size - 1]) {
        transitions[digit] += weight;
        transitionMatches += 1;
      }
    });
    const base = frequency.map((value) => value / Math.max(totalWeight, 1e-9));
    if (transitionMatches < 5 || transitionWeight === 0) return base;
    const transitionTotal = transitions.reduce((sum, value) => sum + value, 0);
    const conditional = transitions.map((value) => value / Math.max(transitionTotal, 1e-9));
    return base.map((value, index) => value * (1 - transitionWeight) + conditional[index] * transitionWeight);
  }

  function predict(history: number[], target: Target, transitionWeight: number) {
    const probabilities = distribution(history, transitionWeight);
    if (target === "digit") {
      return probabilities.indexOf(Math.max(...probabilities));
    }
    const even = probabilities.reduce((sum, value, digit) => sum + (digit % 2 === 0 ? value : 0), 0);
    const over = probabilities.slice(5).reduce((sum, value) => sum + value, 0);
    return target === "evenOdd" ? (even >= 0.5 ? "EVEN" : "ODD") : (over >= 0.5 ? "OVER" : "UNDER");
  }

  function actualValue(digit: number, target: Target) {
    return target === "digit" ? digit : target === "evenOdd"
      ? (digit % 2 === 0 ? "EVEN" : "ODD")
      : (digit >= 5 ? "OVER" : "UNDER");
  }

  function wilsonLower(correct: number, tested: number) {
    if (!tested) return 0;
    const z = 1.96;
    const p = correct / tested;
    const denominator = 1 + z * z / tested;
    const centre = p + z * z / (2 * tested);
    const margin = z * Math.sqrt((p * (1 - p) / tested) + z * z / (4 * tested * tested));
    return Math.max(0, (centre - margin) / denominator) * 100;
  }

  const selected: Record<Target, Model> = {} as Record<Target, Model>;
  for (const target of targets) {
    const candidates: Model[] = [];
    for (const windowSize of candidateWindows) {
      for (const transitionWeight of [0, 0.25, 0.5]) {
        let correct = 0;
        let tested = 0;
        for (let i = holdoutStart; i < digits.length; i++) {
          const history = digits.slice(Math.max(0, i - windowSize), i);
          if (history.length < 20) continue;
          if (predict(history, target, transitionWeight) === actualValue(digits[i], target)) correct++;
          tested++;
        }
        if (tested >= 30) candidates.push({
          window: windowSize, transitionWeight, correct, tested,
          accuracy: correct / tested * 100
        });
      }
    }
    candidates.sort((a, b) => {
      const aScore = wilsonLower(a.correct, a.tested);
      const bScore = wilsonLower(b.correct, b.tested);
      return bScore - aScore || b.accuracy - a.accuracy;
    });
    selected[target] = candidates[0] ?? {
      window: Math.min(50, digits.length - 1), transitionWeight: 0,
      correct: 0, tested: 0, accuracy: 0
    };
  }

  function forecast(target: Target) {
    const model = selected[target];
    const history = digits.slice(-model.window);
    const probabilities = distribution(history, model.transitionWeight);
    const prediction = predict(history, target, model.transitionWeight);
    const confidence = target === "digit"
      ? probabilities[Number(prediction)] * 100
      : target === "evenOdd"
        ? Math.max(
            probabilities.reduce((sum, value, digit) => sum + (digit % 2 === 0 ? value : 0), 0),
            probabilities.reduce((sum, value, digit) => sum + (digit % 2 === 1 ? value : 0), 0)
          ) * 100
        : Math.max(probabilities.slice(0, 5).reduce((a, b) => a + b, 0), probabilities.slice(5).reduce((a, b) => a + b, 0)) * 100;
    return {
      prediction: target === "overUnder" ? (prediction === "OVER" ? "OVER (5–9)" : "UNDER (0–4)") : prediction,
      recentFrequency: Number(confidence.toFixed(1)),
      signalStrength: Number(confidence.toFixed(1)),
      accuracy: Number(model.accuracy.toFixed(1)),
      validationLowerBound: Number(wilsonLower(model.correct, model.tested).toFixed(1)),
      modelWindow: model.window,
      transitionWeight: model.transitionWeight,
      validationSamples: model.tested
    };
  }

  const digitForecast = forecast("digit");
  const parityForecast = forecast("evenOdd");
  const rangeForecast = forecast("overUnder");
  const recentTotal = Math.min(50, digits.length);
  return {
    asset,
    ready: true,
    sampleSize: digits.length,
    latestDigit: digits[digits.length - 1],
    testedPredictions: Math.min(...targets.map((target) => selected[target].tested)),
    analysisMode: "ADAPTIVE_ENSEMBLE_WALK_FORWARD",
    targetAccuracy: 60,
    digit: { ...digitForecast, recentFrequency: Number((recentCounts[Number(digitForecast.prediction)] / recentTotal * 100).toFixed(1)) },
    evenOdd: parityForecast,
    overUnder: rangeForecast,
    counts: counts.map((count: number, digit: number) => ({
      digit, count, percentage: Number((count / digits.length * 100).toFixed(1))
    })),
    recentDigits: digits.slice(-20).reverse(),
    recentParityStreak: digits.slice(-5).every((digit: number) => digit % 2 === digits[digits.length - 1] % 2),
    modelDiagnostics: {
      validationMethod: "Rolling out-of-sample walk-forward",
      candidateWindows: candidateWindows,
      digit: selected.digit,
      evenOdd: selected.evenOdd,
      overUnder: selected.overUnder
    },
    disclaimer: "Jimmy's adaptive model compares multiple lookback windows and transition-weighted frequency models using rolling out-of-sample tests. Validation accuracy and the 95% Wilson lower bound describe historical test performance, not the probability or guarantee of the next trade winning."
  };
}
