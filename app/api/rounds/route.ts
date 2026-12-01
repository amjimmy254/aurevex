import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { MARKET_SYMBOLS } from "@/lib/market-data";
import {
  deriveRoundDigitPercentages,
  verifyRoundSeed
} from "@/lib/provably-fair";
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
         CASE
           WHEN status = 'SETTLED'
             AND revealed_at IS NOT NULL
           THEN revealed_server_seed
           ELSE NULL
         END AS revealed_server_seed,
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

    const privateSeed = decryptRoundSeed(
      round.encrypted_server_seed
    );

    if (!verifyRoundSeed(privateSeed, round.commitment)) {
      throw new Error("Round seed commitment verification failed.");
    }

    const digitPercentages = deriveRoundDigitPercentages(
      privateSeed,
      round.id,
      round.asset
    );

    return NextResponse.json(
      {
        round: {
          id: round.id,
          asset: round.asset,
          algorithmVersion: round.algorithm_version,
         commitment: round.commitment,
          status: round.status,
          digitPercentages,
          movementCount: 500,
          startsAt: round.starts_at,
          endsAt: round.ends_at,
          revealedServerSeed: round.revealed_server_seed,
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
