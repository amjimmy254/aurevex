import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { getSelectedAccountMode } from "@/lib/account-mode";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Please sign in." }, { status: 401 });

  // AUREVEX is operating as a demo-only simulator.
  // Do not restore a previously selected REAL mode from account preferences.
  return NextResponse.json({ mode: "DEMO" }, {
    headers: { "Cache-Control": "no-store" }
  });
}

export async function PUT(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Please sign in." }, { status: 401 });

  let body: { mode?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  if (body.mode === "REAL") {
    return NextResponse.json(
      { error: "REAL mode is unavailable. AUREVEX currently supports virtual demo trading only." },
      { status: 410, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (body.mode !== "DEMO") {
    return NextResponse.json({ error: "Choose DEMO mode." }, { status: 400 });
  }

  try {
    await db.query(
      `INSERT INTO public.user_account_modes (user_id, selected_mode, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id) DO UPDATE
       SET selected_mode = EXCLUDED.selected_mode, updated_at = NOW()`,
      [userId, body.mode]
    );
    return NextResponse.json({ success: true, mode: body.mode }, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch (error) {
    console.error("Account mode update failed:", error);
    return NextResponse.json({ error: "Could not update account mode." }, { status: 503 });
  }
}
