import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedUserId } from "@/lib/auth";
import { getSelectedAccountMode } from "@/lib/account-mode";
import { getActivePredictorSubscription, isAurevexPremiumOwner, buildAiPrediction } from "@/lib/ai-predictor";
import { MARKET_SYMBOLS } from "@/lib/market-data";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);
  if (!userId) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const selectedMode = await getSelectedAccountMode(userId);
  if (selectedMode !== "REAL" || request.nextUrl.searchParams.get("mode") !== "REAL") {
    return NextResponse.json({ error: "AI Predictor is available in REAL mode only." }, { status: 403 });
  }
  const ownerAccess = await isAurevexPremiumOwner(userId);
  const subscription = ownerAccess ? null : await getActivePredictorSubscription(userId);
  if (!ownerAccess && !subscription) return NextResponse.json({ error: "An active AI Predictor subscription is required.", code: "SUBSCRIPTION_REQUIRED" }, { status: 402 });
  const asset = request.nextUrl.searchParams.get("asset") || "Volatility 10 Index";
  if (!Object.prototype.hasOwnProperty.call(MARKET_SYMBOLS, asset)) {
    return NextResponse.json({ error: "Unsupported market." }, { status: 400 });
  }
  try {
    const prediction = await buildAiPrediction(asset, ownerAccess);
    return NextResponse.json({ prediction, ownerAccess, expiresAt: subscription?.expires_at ?? null }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("AI Predictor analysis failed:", error);
    return NextResponse.json({ error: "Prediction analysis is temporarily unavailable." }, { status: 503 });
  }
}
