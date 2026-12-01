import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { db } from "@/lib/db";
import { decryptRoundSeed } from "@/lib/round-seed-vault";
import { verifyRoundSeed } from "@/lib/provably-fair";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const secret = process.env.AUREVEX_ROUND_SETTLEMENT_SECRET;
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

    const result = await client.query(
      `SELECT id, commitment, encrypted_server_seed,
              status, ends_at
       FROM public.market_rounds
       WHERE id = $1
       FOR UPDATE`,
      [roundId]
    );

    const round = result.rows[0];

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
        roundId
      });
    }

    if (round.status !== "ACTIVE") {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "Round is not active." },
        { status: 409 }
      );
    }

    if (new Date(round.ends_at).getTime() > Date.now()) {
      await client.query("ROLLBACK");

      return NextResponse.json(
        { error: "Round has not expired yet." },
        { status: 409 }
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

    const updated = await client.query(
      `UPDATE public.market_rounds
       SET status = 'SETTLED',
           revealed_server_seed = $2,
           revealed_at = NOW()
       WHERE id = $1
         AND status = 'ACTIVE'
         AND ends_at <= NOW()
       RETURNING id`,
      [roundId, seed]
    );

    if (updated.rowCount !== 1) {
      throw new Error("Round settlement was not confirmed.");
    }

    await client.query("COMMIT");

    return NextResponse.json({
      success: true,
      roundId,
      status: "SETTLED",
      seedVerified: true
    });
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Round settlement failed:", error);

    return NextResponse.json(
      { error: "Could not settle round." },
      { status: 500 }
    );
  } finally {
    client.release();
  }
}
