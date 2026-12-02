import { NextRequest, NextResponse } from "next/server";

import { getAuthenticatedUserId } from "@/lib/auth";
import { MARKET_SYMBOLS } from "@/lib/market-data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

export async function POST(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please log in again." },
      { status: 401 }
    );
  }

  const creatorSecret =
    process.env.AUREVEX_ROUND_CREATOR_SECRET;

  const settlementSecret =
    process.env.AUREVEX_ROUND_SETTLEMENT_SECRET;

  if (!creatorSecret || !settlementSecret) {
    return NextResponse.json(
      { error: "Round synchronisation is not configured." },
      { status: 503 }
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

  if (!Object.prototype.hasOwnProperty.call(MARKET_SYMBOLS, asset)) {
    return NextResponse.json(
      { error: "Unsupported asset." },
      { status: 400 }
    );
  }

  const origin = request.nextUrl.origin;

  try {
    // Ensure an active round exists. The creator endpoint
    // serializes concurrent creation attempts per asset.
    const creation = await postInternal(
      origin,
      "/api/internal/rounds/create",
      creatorSecret,
      { asset }
    );

    if (!creation.ok && creation.status !== 409) {
      return NextResponse.json(
        { error: "Could not prepare the market round." },
        { status: 503 }
      );
    }

    const createdRound =
      (creation.payload as any)?.round;

    if (
      createdRound &&
      createdRound.status !== "ACTIVE"
    ) {
      return NextResponse.json(
        { error: "The market round is not active yet." },
        { status: 409 }
      );
    }

    const roundId = String(createdRound?.id || "");

    if (!roundId) {
      return NextResponse.json(
        { error: "No active market round was returned." },
        { status: 503 }
      );
    }

    // The advance endpoint locks the round row and records
    // only movements due on the shared animation clock.
    const advancement = await postInternal(
      origin,
      "/api/internal/rounds/advance",
      settlementSecret,
      { roundId }
    );

    if (!advancement.ok) {
      return NextResponse.json(
        { error: "Could not synchronise market movements." },
        { status: 503 }
      );
    }

    const result = advancement.payload as {
      movementCount?: number;
      newMovements?: number;
      settled?: boolean;
      alreadySettled?: boolean;
    };

    // Prepare the next round after this one has settled.
    if (result.settled || result.alreadySettled) {
      const nextRound = await postInternal(
        origin,
        "/api/internal/rounds/create",
        creatorSecret,
        { asset }
      );

      if (!nextRound.ok && nextRound.status !== 409) {
        console.error(
          "Next round creation failed:",
          nextRound.status
        );
      }
    }

    return NextResponse.json(
      {
        success: true,
        roundId,
        movementCount: result.movementCount ?? 0,
        newMovements: result.newMovements ?? 0,
        settled: Boolean(result.settled || result.alreadySettled),
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Round synchronisation failed:", error);

    return NextResponse.json(
      { error: "Round synchronisation failed." },
      { status: 500 }
    );
  }
}
