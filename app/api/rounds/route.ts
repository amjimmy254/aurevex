import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { MARKET_SYMBOLS } from "@/lib/market-data";
import { verifyRoundSeed } from "@/lib/provably-fair";
import { decryptRoundSeed } from "@/lib/round-seed-vault";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const asset = request.nextUrl.searchParams.get("asset")?.trim();

  if (asset && !MARKET_SYMBOLS[asset]) {
    return NextResponse.json(
      { error: "Unsupported asset." },
      { status: 400 }
    );
  }

  try {
    const result = await db.query(
      `SELECT
         id,
         asset,
         algorithm_version,
         commitment,
         encrypted_server_seed,
         status,
         starts_at,
         ends_at,
         movement_count,
         revealed_server_seed,
         revealed_at
       FROM public.market_rounds
       WHERE status IN ('COMMITTED', 'ACTIVE', 'SETTLED')
         AND ($1::TEXT IS NULL OR asset = $1)
       ORDER BY starts_at DESC
       LIMIT 1`,
      [asset || null]
    );

    const round = result.rows[0];

    if (!round) {
      return NextResponse.json(
        {
          round: null,
          message: "No published round is available for this asset yet."
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const [movementResult, historyResult] = await Promise.all([
      db.query(
        `SELECT digit, COUNT(*)::INTEGER AS count
         FROM public.market_round_movements
         WHERE round_id = $1
         GROUP BY digit`,
        [round.id]
      ),
      db.query(
        `SELECT
           movement_index,
           digit,
           recorded_at
         FROM public.market_round_movements
         WHERE round_id = $1
         ORDER BY movement_index DESC
         LIMIT 500`,
        [round.id]
      )
    ]);

    const counts = Array(10).fill(0);

    for (const row of movementResult.rows) {
      counts[Number(row.digit)] = Number(row.count);
    }

  const movementCount = counts.reduce(
  (total, count) => total + count,
  0
);

    const digitPercentages = counts.map((count, digit) => ({
      digit,
      count,
      percentage: movementCount > 0
        ? Number(((count / movementCount) * 100).toFixed(1))
        : 0
    }));

    const movements = historyResult.rows
      .reverse()
      .map((row) => ({
        movementIndex: Number(row.movement_index),
        digit: Number(row.digit),
        recordedAt: row.recorded_at
      }));

    let revealedServerSeed: string | null = null;

    if (round.status === "SETTLED" && round.revealed_at) {
      revealedServerSeed = round.revealed_server_seed;

      const privateSeed = decryptRoundSeed(
        round.encrypted_server_seed
      );

      if (
        !revealedServerSeed ||
        privateSeed !== revealedServerSeed ||
        !verifyRoundSeed(privateSeed, round.commitment)
      ) {
        throw new Error("Round seed verification failed.");
      }
    }

    return NextResponse.json(
      {
        round: {
          id: round.id,
          asset: round.asset,
          algorithmVersion: round.algorithm_version,
          commitment: round.commitment,
          status: round.status,
          digitPercentages,
          movementCount,
          movements,
          startsAt: round.starts_at,
          endsAt: round.ends_at,
          revealedServerSeed,
          revealedAt: round.revealed_at
        }
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Public round lookup failed:", error);

    return NextResponse.json(
      { error: "Could not retrieve round verification data." },
      { status: 500 }
    );
  }
}
