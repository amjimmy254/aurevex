import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { db } from "@/lib/db";
import {
  deriveRoundDigit,
  verifyRoundSeed
} from "@/lib/provably-fair";
import { decryptRoundSeed } from "@/lib/round-seed-vault";
import {
  getAnimationTickCount
} from "@/lib/market-animation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const secret = process.env.AUREVEX_ROUND_SETTLEMENT_SECRET;
  const supplied = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");

  if (!secret || !supplied) return false;

  const expected = Buffer.from(secret);
  const actual = Buffer.from(supplied);

  return (
    expected.length === actual.length &&
    timingSafeEqual(expected, actual)
  );
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }

  let body: { roundId?: string };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request." },
      { status: 400 }
    );
  }

  const roundId = String(body.roundId || "").trim();

  if (!/^[0-9a-f-]{36}$/i.test(roundId)) {
    return NextResponse.json(
      { error: "Invalid round ID." },
      { status: 400 }
    );
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    const clockResult = await client.query(
      `SELECT epoch_started_at
       FROM public.market_animation_clock
       WHERE clock_id = 1`
    );

    if (!clockResult.rows[0]) {
      throw new Error("Animation clock is missing.");
    }

    const epochStartedAt = clockResult.rows[0].epoch_started_at;

    const roundResult = await client.query(
      `SELECT
         id,
         asset,
         commitment,
         encrypted_server_seed,
         status,
         starts_at,
         movement_count
       FROM public.market_rounds
       WHERE id = $1
       FOR UPDATE`,
      [roundId]
    );

    const round = roundResult.rows[0];

    if (!round) {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "Round not found." },
        { status: 404 }
      );
    }

    if (round.status === "SETTLED") {
      await client.query("COMMIT");

      return NextResponse.json({
        success: true,
        alreadySettled: true,
        movementCount: Number(round.movement_count)
      });
    }

    if (round.status !== "ACTIVE") {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "Round is not active." },
        { status: 409 }
      );
    }

    const roundStartTick = getAnimationTickCount(
      epochStartedAt,
      round.starts_at
    );

    const currentTick = getAnimationTickCount(
      epochStartedAt,
      new Date()
    );

    const dueMovementCount = Math.max(
      0,
      Math.min(500, currentTick - roundStartTick)
    );

    const previousCount = Number(round.movement_count);
    if (
  !Number.isInteger(previousCount) ||
  previousCount < 0 ||
  previousCount > 500
) {
  throw new Error("Invalid stored movement count.");
}

const existingMovementStats = await client.query(
  `SELECT
     COUNT(*)::INTEGER AS total,
     MIN(movement_index)::INTEGER AS first_index,
     MAX(movement_index)::INTEGER AS last_index
   FROM public.market_round_movements
   WHERE round_id = $1`,
  [round.id]
);

const existingStats = existingMovementStats.rows[0];
const existingTotal = Number(existingStats.total);

const existingSequenceIsValid =
  existingTotal === previousCount &&
  (
    previousCount === 0 ||
    (
      Number(existingStats.first_index) === 1 &&
      Number(existingStats.last_index) === previousCount
    )
  );

if (!existingSequenceIsValid) {
  throw new Error(
    "Stored movement sequence is incomplete or inconsistent."
  );
}

 const seed = decryptRoundSeed(
  round.encrypted_server_seed
);

if (!verifyRoundSeed(seed, round.commitment.trim())) {
  throw new Error(
    "Round seed does not match its published commitment."
  );
}

const movementsToInsert = [];

    for (
      let movementIndex = previousCount + 1;
      movementIndex <= dueMovementCount;
      movementIndex++
    ) {
      const animationTickIndex =
        roundStartTick + movementIndex;

      const digit = deriveRoundDigit(
        seed,
        round.id,
        round.asset,
        movementIndex
      );

      movementsToInsert.push({
        movementIndex,
        animationTickIndex,
        digit
      });
    }

    for (const movement of movementsToInsert) {
      await client.query(
        `INSERT INTO public.market_round_movements (
           round_id,
           movement_index,
           animation_tick_index,
           digit
         )
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [
          round.id,
          movement.movementIndex,
          movement.animationTickIndex,
          movement.digit
        ]
      );
    }

  const countResult = await client.query(
  `SELECT
     COUNT(*)::INTEGER AS movement_count,
     MIN(movement_index)::INTEGER AS first_index,
     MAX(movement_index)::INTEGER AS last_index
   FROM public.market_round_movements
   WHERE round_id = $1`,
  [round.id]
);

const movementStats = countResult.rows[0];
const recordedCount = Number(movementStats.movement_count);

await client.query(
  `UPDATE public.market_rounds
   SET movement_count = $2
   WHERE id = $1`,
  [round.id, recordedCount]
);
    const tradeSettlementResult = await client.query(
  `SELECT public.aurevex_settle_due_real_trades($1::uuid)
     AS settled_count`,
  [round.id]
);

const settledTradeCount = Number(
  tradeSettlementResult.rows[0]?.settled_count || 0
);

// New genuine sessions use trade-relative two-second boundaries. The legacy
// function above continues processing only sessions created before rollout.
const intervalSettlementResult = await client.query(
  `SELECT public.aurevex_settle_due_real_trades_v2($1::uuid)
     AS settled_count`,
  [round.id]
);
const intervalSettledTradeCount = Number(
  intervalSettlementResult.rows[0]?.settled_count || 0
);

const completeSequence =
  recordedCount === 500 &&
  Number(movementStats.first_index) === 1 &&
  Number(movementStats.last_index) === 500;

let settled = false;

if (completeSequence) {
  const settledResult = await client.query(
    `UPDATE public.market_rounds
     SET status = 'SETTLED',
         revealed_server_seed = $2,
         revealed_at = NOW()
     WHERE id = $1
       AND status = 'ACTIVE'
       AND movement_count = 500
     RETURNING id`,
    [round.id, seed]
  );

  settled = settledResult.rowCount === 1;
}
    await client.query("COMMIT");

    return NextResponse.json({
  success: true,
  roundId: round.id,
  movementCount: recordedCount,
  newMovements: movementsToInsert.length,
  settled,
  settledTradeCount: settledTradeCount + intervalSettledTradeCount
});
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Round movement advancement failed:", error);

    return NextResponse.json(
      { error: "Could not advance round movements." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
