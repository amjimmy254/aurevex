import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await db.query(
      `SELECT
         id,
         asset,
         algorithm_version,
         commitment,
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
       ORDER BY starts_at DESC
       LIMIT 1`
    );

    const round = result.rows[0];

    if (!round) {
      return NextResponse.json(
        {
          round: null,
          message: "No published round is available yet."
        },
        {
          headers: { "Cache-Control": "no-store" }
        }
      );
    }

    return NextResponse.json(
      {
        round: {
          id: round.id,
          asset: round.asset,
          algorithmVersion: round.algorithm_version,
          commitment: round.commitment,
          status: round.status,
          startsAt: round.starts_at,
          endsAt: round.ends_at,
          revealedServerSeed: round.revealed_server_seed,
          revealedAt: round.revealed_at
        }
      },
      {
        headers: { "Cache-Control": "no-store" }
      }
    );
  } catch (error) {
    console.error("Public round lookup failed:", error);

    return NextResponse.json(
      {
        error: "Could not retrieve round verification data."
      },
      { status: 500 }
    );
  }
}
