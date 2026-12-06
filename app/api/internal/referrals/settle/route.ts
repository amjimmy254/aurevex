import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function nairobiDate(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return \`\${values.year}-\${values.month}-\${values.day}\`;
}

function previousNairobiDate() {
  const today = nairobiDate(new Date()).split("-").map(Number);
  return nairobiDate(new Date(Date.UTC(today[0], today[1] - 1, today[2] - 1, 12)));
}

function authorized(request: NextRequest) {
  const secret = process.env.AUREVEX_RAILWAY_MONITOR_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!secret || !supplied) return false;
  const expected = Buffer.from(secret);
  const actual = Buffer.from(supplied);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: { earningDate?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const earningDate = String(body.earningDate || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(earningDate) || earningDate !== previousNairobiDate()) {
    return NextResponse.json({ error: "Only the previous completed Nairobi day can be processed." }, { status: 400 });
  }

  try {
    const result = await db.query(
      "SELECT public.aurevex_process_referral_commissions($1::date) AS inserted_count",
      [earningDate]
    );
    return NextResponse.json({
      success: true,
      earningDate,
      commissionsCreated: Number(result.rows[0]?.inserted_count || 0)
    });
  } catch (error) {
    console.error("Daily referral commission processing failed:", error);
    return NextResponse.json({ error: "Daily referral commission processing failed." }, { status: 500 });
  }
}
