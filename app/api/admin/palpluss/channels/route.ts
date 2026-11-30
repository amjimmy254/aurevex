import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthenticatedUserId } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PalplussChannel = {
  id?: unknown;
  category?: unknown;
  type?: unknown;
  shortcode?: unknown;
  name?: unknown;
  isDefault?: unknown;
};

export async function GET(request: NextRequest) {
  const userId = await getAuthenticatedUserId(request);

  if (!userId) {
    return NextResponse.json(
      { error: "Please sign in again." },
      { status: 401 }
    );
  }

  try {
    const userResult = await db.query(
      "SELECT role FROM app_users WHERE id = $1 LIMIT 1",
      [userId]
    );

    if (userResult.rows[0]?.role !== "ADMIN") {
      return NextResponse.json(
        { error: "Administrator access required." },
        { status: 403 }
      );
    }

    const apiKey = process.env.PALPLUSS_API_KEY;
    const configuredChannelId = process.env.PALPLUSS_CHANNEL_ID?.trim();

    if (!apiKey) {
      return NextResponse.json(
        { error: "PalPluss API key is not configured." },
        { status: 503 }
      );
    }

    const response = await fetch(
      "https://api.palpluss.com/v1/payment-wallet/channels",
      {
        method: "GET",
        headers: {
          Authorization: `Basic ${apiKey}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!response.ok) {
      return NextResponse.json(
        {
          error: response.status === 401
            ? "PalPluss rejected the configured API key."
            : "Could not retrieve PalPluss channels.",
          providerStatus: response.status,
        },
        { status: 502 }
      );
    }

    const payload = await response.json();

    if (
      payload?.success !== true ||
      !Array.isArray(payload?.data?.items)
    ) {
      return NextResponse.json(
        { error: "Unexpected PalPluss response." },
        { status: 502 }
      );
    }

    const channels = payload.data.items.map((channel: PalplussChannel) => ({
      id: typeof channel.id === "string" ? channel.id : null,
      category: typeof channel.category === "string" ? channel.category : null,
      type: typeof channel.type === "string" ? channel.type : null,
      shortcode: typeof channel.shortcode === "string" ? channel.shortcode : null,
      name: typeof channel.name === "string" ? channel.name : null,
      isDefault: channel.isDefault === true,
    }));

    const configuredChannelMatches = configuredChannelId
      ? channels.some(
          (channel: { id: string | null }) =>
            channel.id === configuredChannelId
        )
      : null;

    return NextResponse.json(
      {
        success: true,
        channels,
        aurevexConfiguration: {
          channelIdConfigured: Boolean(configuredChannelId),
          configuredChannelMatches,
          usesProviderDefault: !configuredChannelId,
        },
      },
      {
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch (error) {
    console.error("PalPluss channel diagnostic failed:", {
      name: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      { error: "Could not complete the channel diagnostic." },
      { status: 502 }
    );
  }
}
