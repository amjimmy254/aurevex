import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";

import { db } from "@/lib/db";
import { MARKET_SYMBOLS } from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: NextRequest): boolean {
  const supplied = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");
  if (!supplied) return false;
  const secrets = [
    process.env.CRON_SECRET,
    process.env.AUREVEX_SCHEDULER_SECRET,
    process.env.AUREVEX_CRON_SECRET,
  ].filter(
    (secret): secret is string =>
      typeof secret === "string" && secret.length > 0
  );
  return secrets.some((secret) => {
    const expected = Buffer.from(secret);
    const actual = Buffer.from(supplied);
    return (
      expected.length === actual.length &&
      timingSafeEqual(expected, actual)
    );
  });
}

async function postInternal(
  origin: string,
  path: string,
  secret: string,
  body: Record<string, string>
) {
  const response = await fetch(new URL(path, origin), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret}`,
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });

  const payload = await response.json().catch(() => ({}));

  return {
    ok: response.ok,
    status: response.status,
    payload,
  };
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401 }
    );
  }

  const creatorSecret =
    process.env.AUREVEX_ROUND_CREATOR_SECRET;

  const settlementSecret =
    process.env.AUREVEX_ROUND_SETTLEMENT_SECRET;

  if (!creatorSecret || !settlementSecret) {
    return NextResponse.json(
      {
        error:
          "Round scheduler configuration is incomplete.",
      },
      { status: 503 }
    );
  }

  const creatorSecretValue = creatorSecret as string;
  const settlementSecretValue = settlementSecret as string;

  try {
    const activeResult = await db.query(
      `SELECT DISTINCT ON (asset)
         id, asset, status
       FROM public.market_rounds
       WHERE status IN ('COMMITTED', 'ACTIVE')
       ORDER BY asset, starts_at DESC`
    );

    const activeRounds = new Map<
      string,
      { id: string; status: string }
    >();

    for (const round of activeResult.rows) {
      activeRounds.set(round.asset, {
        id: round.id,
        status: round.status,
      });
    }

    const origin = request.nextUrl.origin;
    const assets = Object.keys(MARKET_SYMBOLS);

    const failures: Array<{
      asset: string;
      step: string;
      status: number;
    }> = [];

    let processed = 0;

    async function createRound(asset: string) {
      const result = await postInternal(
        origin,
        "/api/internal/rounds/create",
        creatorSecretValue,
        { asset }
      );

      if (!result.ok && result.status !== 409) {
        failures.push({
          asset,
          step: "create",
          status: result.status,
        });
      }
    }

    async function processAsset(asset: string) {
      const active = activeRounds.get(asset);

      if (!active) {
        await createRound(asset);
        processed++;
        return;
      }

      if (active.status !== "ACTIVE") {
        failures.push({
          asset,
          step: "unexpected-round-status",
          status: 409,
        });
        return;
      }

      const result = await postInternal(
        origin,
        "/api/internal/rounds/advance",
        settlementSecretValue,
        { roundId: active.id }
      );

      if (!result.ok) {
        failures.push({
          asset,
          step: "advance",
          status: result.status,
        });
        return;
      }

      processed++;

      const payload = result.payload as {
        settled?: boolean;
        alreadySettled?: boolean;
      };

      if (payload.settled || payload.alreadySettled) {
        await createRound(asset);
      }
    }

    for (let i = 0; i < assets.length; i += 4) {
      const batch = assets.slice(i, i + 4);
      await Promise.all(
        batch.map((asset) => processAsset(asset))
      );
    }

    if (failures.length > 0) {
      return NextResponse.json(
        {
          success: false,
          processed,
          failures,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      processed,
      assets: assets.length,
    });
  } catch (error) {
    console.error("Round scheduler failed:", error);

    return NextResponse.json(
      { error: "Round scheduler failed." },
      { status: 500 }
    );
  }
}
