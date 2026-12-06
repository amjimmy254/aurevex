import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { db } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    const response = NextResponse.json(
      { error: "Session expired. Please sign in again." },
      { status: 401 }
    );
    response.cookies.delete("aurevex_session");
    return response;
  }

  try {
    const [summaryResult, referralsResult] = await Promise.all([
      db.query(
        `SELECT
           u.referral_code,
           (SELECT COUNT(*)::int FROM app_users referred WHERE referred.referred_by = u.id) AS referral_count,
           COALESCE((
             SELECT SUM(c.commission_amount)
             FROM referral_commissions c
             WHERE c.referrer_user_id = u.id AND c.status IN ('APPROVED', 'PAID')
           ), 0)::numeric(18,2) AS total_earned,
           COALESCE((
             SELECT SUM(c.commission_amount)
             FROM referral_commissions c
             WHERE c.referrer_user_id = u.id AND c.status = 'PENDING'
           ), 0)::numeric(18,2) AS pending_earnings,
           COALESCE((
             SELECT SUM(c.commission_amount)
             FROM referral_commissions c
             WHERE c.referrer_user_id = u.id
               AND c.earning_date = CURRENT_DATE
               AND c.status IN ('APPROVED', 'PAID')
           ), 0)::numeric(18,2) AS today_earned
         FROM app_users u
         WHERE u.id = $1
         LIMIT 1`,
        [userId]
      ),
      db.query(
        `SELECT display_name, created_at
         FROM app_users
         WHERE referred_by = $1
         ORDER BY created_at DESC
         LIMIT 50`,
        [userId]
      )
    ]);

    const summary = summaryResult.rows[0];
    if (!summary?.referral_code) {
      return NextResponse.json(
        { error: "Your referral profile is not ready yet. Please refresh shortly." },
        { status: 503 }
      );
    }

    const code = String(summary.referral_code);
    const referralLink = `https://aurevex.co.ke/?ref=${encodeURIComponent(code)}`;

    return NextResponse.json(
      {
        referralCode: code,
        referralLink,
        referralCount: Number(summary.referral_count || 0),
        totalEarned: Number(summary.total_earned || 0),
        pendingEarnings: Number(summary.pending_earnings || 0),
        todayEarned: Number(summary.today_earned || 0),
        currency: "KES",
        referrals: referralsResult.rows.map((row) => ({
          name: row.display_name || "AUREVEX member",
          joinedAt: row.created_at
        }))
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    console.error("Referral dashboard error:", error);
    return NextResponse.json(
      { error: "Could not load your referral information." },
      { status: 500 }
    );
  }
}
