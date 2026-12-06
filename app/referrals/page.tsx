"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

type ReferralData = {
  referralCode: string;
  referralLink: string;
  referralCount: number;
  totalEarned: number;
  pendingEarnings: number;
  todayEarned: number;
  currency: string;
  referrals: { name: string; joinedAt: string }[];
};

export default function ReferralsPage() {
  const [data, setData] = useState<ReferralData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/referrals", { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load referrals.");
        if (active) setData(result);
      })
      .catch((err) => {
        if (active) setError(err.message || "Could not load referrals.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function copyLink() {
    if (!data?.referralLink) return;
    try {
      await navigator.clipboard.writeText(data.referralLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Copy was unavailable. Select and copy your referral link instead.");
    }
  }

  const money = (amount: number) =>
    new Intl.NumberFormat("en-KE", {
      style: "currency",
      currency: data?.currency || "KES",
      maximumFractionDigits: 2
    }).format(amount);

  return (
    <main style={{
      minHeight: "100vh",
      background: "#080d18",
      color: "#f1f5f9",
      fontFamily: "Arial, sans-serif",
      padding: "24px 16px 40px"
    }}>
      <div style={{ maxWidth: 760, margin: "0 auto" }}>
        <header style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 16,
          marginBottom: 28
        }}>
          <strong style={{ letterSpacing: 3, fontSize: 19 }}>AUREVEX</strong>
          <Link href="/" style={{ color: "#d9ad55", textDecoration: "none" }}>← Dashboard</Link>
        </header>

        <section style={{
          background: "linear-gradient(145deg, #17152a, #101827)",
          border: "1px solid #49356e",
          borderRadius: 18,
          padding: 24,
          marginBottom: 16
        }}>
          <div style={{ color: "#d9ad55", fontSize: 11, fontWeight: 800, letterSpacing: 2 }}>AUREVEX REWARDS</div>
          <h1 style={{ fontSize: 30, margin: "10px 0 8px" }}>Refer &amp; Earn</h1>
          <div style={{ fontSize: 48, fontWeight: 900, color: "#20c997" }}>REWARDS</div>
          <p style={{ color: "#aab4c5", lineHeight: 1.6, margin: 0 }}>
            Invite new members with your personal link and earn eligible referral rewards.
            Commissions are subject to programme eligibility and reconciliation terms.
          </p>
        </section>

        {loading && <p style={{ color: "#aab4c5" }}>Loading your referral dashboard…</p>}
        {error && <p role="alert" style={{ color: "#ff7185" }}>{error}</p>}

        {data && (
          <>
            <section style={{
              background: "#101827",
              border: "1px solid #29364b",
              borderRadius: 16,
              padding: 20,
              marginBottom: 16
            }}>
              <div style={{ color: "#8c9bb1", fontSize: 11, letterSpacing: 1.5, fontWeight: 700 }}>YOUR UNIQUE REFERRAL CODE</div>
              <div style={{ fontSize: 27, fontWeight: 900, letterSpacing: 2, margin: "10px 0 16px" }}>{data.referralCode}</div>
              <label htmlFor="aurevex-referral-link" style={{ display: "block", color: "#8c9bb1", fontSize: 11, marginBottom: 7 }}>YOUR PERSONAL WEBSITE LINK</label>
              <input
                id="aurevex-referral-link"
                readOnly
                value={data.referralLink}
                onFocus={(event) => event.currentTarget.select()}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  padding: 13,
                  borderRadius: 9,
                  border: "1px solid #35445c",
                  background: "#080d18",
                  color: "#f1f5f9",
                  fontSize: 13
                }}
              />
              <button type="button" onClick={copyLink} style={{
                width: "100%",
                padding: 14,
                marginTop: 12,
                border: 0,
                borderRadius: 9,
                background: "#d9ad55",
                color: "#08090c",
                fontWeight: 900,
                cursor: "pointer"
              }}>{copied ? "LINK COPIED" : "COPY REFERRAL LINK"}</button>
            </section>

            <section style={{
              display: "grid",
              gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
              gap: 10,
              marginBottom: 16
            }}>
              {[
                ["TOTAL REFERRALS", String(data.referralCount)],
                ["TOTAL EARNED", money(data.totalEarned)],
                ["EARNED TODAY", money(data.todayEarned)],
                ["PENDING COMMISSION", money(data.pendingEarnings)]
              ].map(([label, value]) => (
                <div key={label} style={{
                  background: "#101827",
                  border: "1px solid #29364b",
                  borderRadius: 13,
                  padding: 16,
                  minWidth: 0
                }}>
                  <div style={{ color: "#8c9bb1", fontSize: 10, letterSpacing: 1, fontWeight: 700 }}>{label}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, marginTop: 9, overflowWrap: "anywhere" }}>{value}</div>
                </div>
              ))}
            </section>

            <section style={{
              background: "#101827",
              border: "1px solid #29364b",
              borderRadius: 16,
              padding: 20,
              marginBottom: 16
            }}>
              <h2 style={{ margin: "0 0 14px", fontSize: 19 }}>How it works</h2>
              {[
                "Share your personal AUREVEX link.",
                "Your friends open the website and create an account.",
                "Their account is permanently linked to your referral code.",
                "Eligible referral activity is reconciled daily under the programme terms."
              ].map((step, index) => (
                <div key={step} style={{ display: "flex", gap: 12, margin: "12px 0", color: "#c3ccda", lineHeight: 1.5 }}>
                  <span style={{
                    flex: "0 0 25px",
                    height: 25,
                    display: "grid",
                    placeItems: "center",
                    borderRadius: "50%",
                    background: "#29213f",
                    color: "#d9ad55",
                    fontWeight: 800,
                    fontSize: 12
                  }}>{index + 1}</span>
                  <span>{step}</span>
                </div>
              ))}
              <p style={{ color: "#8190a5", fontSize: 12, lineHeight: 1.5, marginBottom: 0 }}>
                Commission entries are subject to reconciliation, eligibility checks and the published referral terms. No commission is currently paid automatically.
              </p>
            </section>

            <section style={{
              background: "#101827",
              border: "1px solid #29364b",
              borderRadius: 16,
              padding: 20
            }}>
              <h2 style={{ margin: "0 0 14px", fontSize: 19 }}>Your referrals</h2>
              {data.referrals.length === 0 ? (
                <p style={{ color: "#8190a5" }}>No referrals yet. Share your link to invite your first member.</p>
              ) : data.referrals.map((referral, index) => (
                <div key={index} style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "12px 0",
                  borderBottom: "1px solid #263449"
                }}>
                  <strong>{referral.name}</strong>
                  <span style={{ color: "#8190a5", fontSize: 12 }}>{new Date(referral.joinedAt).toLocaleDateString()}</span>
                </div>
              ))}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
