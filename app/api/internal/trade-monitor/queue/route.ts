import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: NextRequest) {
  const supplied = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");

  if (!supplied) return false;

  const secrets = [
    process.env.AUREVEX_RAILWAY_MONITOR_SECRET,
    process.env.AUREVEX_TRADE_MONITOR_SECRET
  ].filter(
    (secret): secret is string =>
      typeof secret === "string" && secret.length > 0
  );

  return secrets.some((secret) => {
    const expectedBuffer = Buffer.from(secret);
    const suppliedBuffer = Buffer.from(supplied);

    return (
      expectedBuffer.length === suppliedBuffer.length &&
      timingSafeEqual(expectedBuffer, suppliedBuffer)
    );
  });
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const [demo, genuine] = await Promise.all([
      db.query(
        `SELECT id
         FROM public.demo_trades
         WHERE status = 'PENDING'
           AND (
             last_processed_at IS NOT NULL
             OR created_at >= NOW() - INTERVAL '15 minutes'
           )
         ORDER BY created_at ASC`
      ),
      db.query(
        `SELECT DISTINCT ON (asset) id, asset
         FROM public.real_trades
         WHERE status = 'OPEN'
         ORDER BY asset, created_at ASC`
      )
    ]);

    return NextResponse.json(
      {
        demoTradeIds: demo.rows.map((row) => String(row.id)),
        realTradeIds: genuine.rows.map((row) => String(row.id)),
        generatedAt: new Date().toISOString()
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0"
        }
      }
    );
  } catch (error) {
    console.error("Trade monitor queue error:", error);
    return NextResponse.json(
      { error: "Could not load active trades." },
      { status: 500 }
    );
  }
}
