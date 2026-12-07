import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { getSelectedAccountMode } from "@/lib/account-mode";
import { getActivePredictorSubscription, isAurevexPremiumOwner, AI_PREDICTOR_PLANS } from "@/lib/ai-predictor";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const selectedMode = await getSelectedAccountMode(userId);
  if (selectedMode !== "REAL" || request.nextUrl.searchParams.get("mode") !== "REAL") {
    return NextResponse.json({ error: "AI Predictor is available in REAL mode only." }, { status: 403 });
  }
  try {
    const ownerAccess = await isAurevexPremiumOwner(userId);
    const subscription = ownerAccess ? null : await getActivePredictorSubscription(userId);
    return NextResponse.json({
      active: ownerAccess || Boolean(subscription),
      ownerAccess,
      paymentsEnabled: process.env.AI_PREDICTOR_PAYMENTS_ENABLED === "true",
      subscription: ownerAccess
        ? { startsAt: null, expiresAt: null }
        : subscription ? { startsAt: subscription.starts_at, expiresAt: subscription.expires_at } : null,
      weeklyPriceUsd: AI_PREDICTOR_PLANS.weekly.priceUsd,
      monthlyPriceUsd: AI_PREDICTOR_PLANS.monthly.priceUsd,
      durationDays: 7
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load Predictor subscription." }, { status: 500 });
  }
}
