import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const secret = process.env.AUREVEX_RAILWAY_MONITOR_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!secret || !supplied) return false;
  const expected = Buffer.from(secret);
  const actual = Buffer.from(supplied);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// Call only after a separately disclosed platform fee has actually been collected.
export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: {
    userId?: string;
    sourceReference?: string;
    feeAmount?: number;
    currency?: string;
    metadata?: Record<string, unknown>;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const userId = String(body.userId || "").trim();
  const sourceReference = String(body.sourceReference || "").trim();
  const feeAmount = Number(body.feeAmount);
  const currency = String(body.currency || "KES").toUpperCase();

  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)) {
    return NextResponse.json({ error: "Invalid user ID." }, { status: 400 });
  }
  if (!sourceReference || sourceReference.length > 200) {
    return NextResponse.json({ error: "A valid fee source reference is required." }, { status: 400 });
  }
  if (!Number.isFinite(feeAmount) || feeAmount <= 0 || feeAmount > 100000000) {
    return NextResponse.json({ error: "Invalid platform fee amount." }, { status: 400 });
  }
  if (currency !== "KES") {
    return NextResponse.json({ error: "Only KES platform fees are supported." }, { status: 400 });
  }

  const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
    ? body.metadata
    : {};

  try {
    const inserted = await db.query(
      \`INSERT INTO public.platform_fee_events (
         user_id, source_reference, fee_amount, currency, status, metadata
       )
       VALUES ($1, $2, $3, $4, 'CONFIRMED', $5::jsonb)
       ON CONFLICT (source_reference) DO NOTHING
       RETURNING id, user_id, source_reference, fee_amount, currency, status, created_at\`,
      [userId, sourceReference, feeAmount.toFixed(2), currency, JSON.stringify(metadata)]
    );

    if (inserted.rows[0]) {
      return NextResponse.json({ success: true, duplicate: false, feeEvent: inserted.rows[0] }, { status: 201 });
    }

    const existing = await db.query(
      \`SELECT id, user_id, source_reference, fee_amount, currency, status, created_at
       FROM public.platform_fee_events
       WHERE source_reference = $1
       LIMIT 1\`,
      [sourceReference]
    );
    const row = existing.rows[0];
    if (
      !row ||
      row.user_id !== userId ||
      Number(row.fee_amount) !== Number(feeAmount.toFixed(2)) ||
      row.currency !== currency
    ) {
      return NextResponse.json({ error: "Fee reference already exists with different details." }, { status: 409 });
    }

    return NextResponse.json({ success: true, duplicate: true, feeEvent: row });
  } catch (error) {
    console.error("Platform fee recording failed:", error);
    return NextResponse.json({ error: "Could not record the verified platform fee." }, { status: 500 });
  }
}
