import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual, randomUUID } from "node:crypto";

import { db } from "@/lib/db";
import { MARKET_SYMBOLS } from "@/lib/market-data";
import {
  createRoundSeed,
  commitRoundSeed
} from "@/lib/provably-fair";
import { encryptRoundSeed } from "@/lib/round-seed-vault";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ROUND_DURATION_SECONDS = 500;

function authorized(request: NextRequest) {
  const secret = process.env.AUREVEX_ROUND_CREATOR_SECRET;
  const supplied = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");

  if (!secret || !supplied) return false;

  const a = Buffer.from(secret);
  const b = Buffer.from(supplied);

  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }

  let body: { asset?: string };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request." },
      { status: 400 }
    );
  }

  const asset = String(body.asset || "").trim();

  if (!MARKET_SYMBOLS[asset]) {
    return NextResponse.json(
      { error: "Unsupported asset." },
      { status: 400 }
    );
  }

  const client = await db.connect();

  try {
    await client.query("BEGIN");

    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext($1))",
      [`aurevex-round:${asset}`]
    );

    const existing = await client.query(
      `SELECT id, commitment, starts_at, ends_at
       FROM public.market_rounds
       WHERE asset = $1
         AND status IN ('COMMITTED', 'ACTIVE')
         AND ends_at > NOW()
       ORDER BY starts_at DESC
       LIMIT 1`,
      [asset]
    );

    if (existing.rows[0]) {
      await client.query("COMMIT");

      return NextResponse.json(
        {
          error: "An active round already exists.",
          round: existing.rows[0]
        },
        { status: 409 }
      );
    }

    const seed = createRoundSeed();
    const commitment = commitRoundSeed(seed);
    const encryptedSeed = encryptRoundSeed(seed);
    const roundId = randomUUID();

    const inserted = await client.query(
      `INSERT INTO public.market_rounds (
         id,
         asset,
         algorithm_version,
         commitment,
         encrypted_server_seed,
         status,
         starts_at,
         ends_at
       )
       VALUES (
         $1, $2, 'AUREVEX-HMAC-SHA256-V1',
         $3, $4, 'ACTIVE',
         NOW(),
         NOW() + ($5 * INTERVAL '1 second')
       )
       RETURNING id, asset, commitment, status,
                 starts_at, ends_at`,
      [
        roundId,
        asset,
        commitment,
        encryptedSeed,
        ROUND_DURATION_SECONDS
      ]
    );

    await client.query("COMMIT");

    return NextResponse.json(
      { round: inserted.rows[0] },
      { status: 201 }
    );
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Round creation failed:", error);

    return NextResponse.json(
      { error: "Could not create market round." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
