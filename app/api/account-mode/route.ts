import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Please sign in." }, { status: 401, headers: noStore });
  }

  // AUREVEX is a virtual simulator. Never infer a genuine-money mode
  // from stale preferences or environment configuration.
  return NextResponse.json({ mode: "DEMO", simulationOnly: true }, { headers: noStore });
}

export async function PUT(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) {
    return NextResponse.json({ error: "Please sign in." }, { status: 401, headers: noStore });
  }

  let body: { mode?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400, headers: noStore });
  }

  if (body.mode === "REAL") {
    return NextResponse.json(
      { error: "Genuine-money mode is unavailable. AUREVEX supports virtual demo trading only.", mode: "DEMO", simulationOnly: true },
      { status: 410, headers: noStore }
    );
  }

  if (body.mode !== "DEMO") {
    return NextResponse.json({ error: "Choose DEMO mode." }, { status: 400, headers: noStore });
  }

  // DEMO is the only supported mode; no preference write is necessary.
  return NextResponse.json({ success: true, mode: "DEMO", simulationOnly: true }, { headers: noStore });
}
