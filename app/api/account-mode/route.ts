import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Please sign in." }, { status: 401, headers: NO_STORE });
  }

  // AUREVEX is a virtual simulator. Never read legacy REAL-mode preferences:
  // stale database values must not re-enable a genuine-money experience.
  return NextResponse.json({ mode: "DEMO", simulationOnly: true }, { headers: NO_STORE });
}

export async function PUT(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Please sign in." }, { status: 401, headers: NO_STORE });
  }

  let body: { mode?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: NO_STORE });
  }

  if (body.mode !== "DEMO") {
    return NextResponse.json(
      { error: "AUREVEX supports virtual DEMO mode only.", mode: "DEMO", simulationOnly: true },
      { status: 410, headers: NO_STORE }
    );
  }

  // DEMO is the only supported mode; no preference write is necessary.
  return NextResponse.json({ success: true, mode: "DEMO", simulationOnly: true }, { headers: NO_STORE });
}
