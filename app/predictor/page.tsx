"use client";

import { useEffect, useState } from "react";

const ASSETS = [
  "Volatility 10 Index", "Volatility 15 (1s) Index", "Volatility 25 (1s) Index",
  "Volatility 25 Index", "Volatility 30 (1s) Index", "Volatility 50 (1s) Index",
  "Volatility 50 Index", "Volatility 75 (1s) Index", "Volatility 75 Index",
  "Volatility 90 (1s) Index"
];

export default function PredictorPage() {
  const [phone, setPhone] = useState("");
  const [plan, setPlan] = useState<"weekly" | "monthly">("weekly");
  const [asset, setAsset] = useState(ASSETS[0]);
  const [subscription, setSubscription] = useState<any>(null);
  const [prediction, setPrediction] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [realMode, setRealMode] = useState(false);
  const [stkTestBusy, setStkTestBusy] = useState(false);

  async function loadSubscription() {
    const response = await fetch("/api/ai-predictor/subscription?mode=REAL", { cache: "no-store" });
    const data = await response.json();
    if (response.ok) setSubscription(data);
    else setMessage(data.error || "Could not check subscription.");
  }

  async function loadPrediction(silent = false) {
    if (!silent) { setLoading(true); setMessage(""); }
    try {
      const response = await fetch("/api/ai-predictor/predictions?mode=REAL&asset=" + encodeURIComponent(asset), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load analysis.");
      setPrediction(data.prediction);
      if (silent) setMessage("");
    } catch (error) {
      if (!silent) {
        setMessage(error instanceof Error ? error.message : "Analysis unavailable.");
        setPrediction(null);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }


  async function sendStkTest() {
    setStkTestBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/ai-predictor/stk-test", {
        method: "POST",
        cache: "no-store",
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "STK test request failed.");
      setMessage(data.message || "STK test request accepted.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "STK test request failed.");
    } finally {
      setStkTestBusy(false);
    }
  }

  async function subscribe() {
    setCheckoutBusy(true); setMessage("");
    try {
      const idempotencyKey = "aip_" + Date.now() + "_" + Math.random().toString(36).slice(2, 10);
      const response = await fetch("/api/ai-predictor/checkout", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, plan, idempotencyKey, mode: "REAL" })
      });
      const data = await response.json();
      if (!response.ok && response.status !== 202) throw new Error(data.error || "Payment request failed.");
      setMessage((data.message || "Payment request is processing.") + (data.reference ? " Reference: " + data.reference : ""));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Payment request failed.");
    } finally { setCheckoutBusy(false); }
  }

  useEffect(() => {
    const requestedMode = new URLSearchParams(window.location.search).get("mode");
    setRealMode(requestedMode === "REAL");
    if (requestedMode === "REAL") void loadSubscription();
  }, []);
  useEffect(() => {
    if (!subscription?.active) return;
    void loadPrediction();
    const refresh = window.setInterval(() => { void loadPrediction(true); }, 10000);
    return () => window.clearInterval(refresh);
  }, [subscription?.active, asset]);

  return (
    <main style={{ minHeight: "100vh", background: "#070b12", color: "#f4f7fb", padding: "24px 16px", fontFamily: "Arial, sans-serif" }}>
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
        {!realMode ? (
          <section style={{ background: "#111a27", border: "1px solid #263448", borderRadius: 16, padding: 22 }}>
            <h1>AI Predictor is for REAL mode only</h1>
            <p style={{ color: "#aab6c5" }}>Switch AUREVEX to REAL mode, then open AI Predictor from the menu.</p>
            <a href="/" style={{ color: "#55d6a3" }}>Return to AUREVEX</a>
          </section>
        ) : <>
        <a href="/" style={{ color: "#8ca5bd", textDecoration: "none" }}>← Back to AUREVEX</a>
        <header style={{ margin: "24px 0" }}>
          <div style={{ color: "#55d6a3", fontSize: 12, letterSpacing: 2, fontWeight: 700 }}>AUREVEX PREMIUM</div>
          <h1 style={{ fontSize: 32, margin: "8px 0" }}>AI Predictor</h1>
          <p style={{ color: "#aab6c5" }}>Live market analysis with measured historical prediction accuracy. 60% is the performance target, not a promised result.</p>
        </header>

        {!subscription?.active ? (
          <section style={{ background: "#111a27", border: "1px solid #263448", borderRadius: 16, padding: 22 }}>
            <h2 style={{ marginTop: 0 }}>Unlock AI Predictor</h2>
            <div style={{ background: "#080f19", border: "1px solid #34445a", borderRadius: 10, padding: 14, margin: "14px 0" }}>
              <strong>One-time M-Pesa delivery test</strong>
              <p style={{ color: "#aab6c5", margin: "8px 0" }}>Sends a KES 1 STK prompt to 0712654194 only. It does not buy a subscription. Do not enter your M-Pesa PIN; cancel or ignore the prompt.</p>
              <button type="button" disabled={stkTestBusy} onClick={sendStkTest} style={{ width: "100%", padding: 12, border: 0, borderRadius: 9, background: "#e8b85c", color: "#171006", fontWeight: 800, opacity: stkTestBusy ? .6 : 1 }}>{stkTestBusy ? "Sending test prompt…" : "Send KES 1 test prompt"}</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 10, margin: "16px 0" }}><button type="button" onClick={() => setPlan("weekly")} style={{ padding: 14, borderRadius: 10, border: plan === "weekly" ? "2px solid #32c98b" : "1px solid #34445a", background: plan === "weekly" ? "#10291f" : "#080f19", color: "white", textAlign: "left" }}><strong style={{ display: "block", fontSize: 24 }}>$10</strong><span>7 days · Weekly</span></button><button type="button" onClick={() => setPlan("monthly")} style={{ padding: 14, borderRadius: 10, border: plan === "monthly" ? "2px solid #32c98b" : "1px solid #34445a", background: plan === "monthly" ? "#10291f" : "#080f19", color: "white", textAlign: "left" }}><strong style={{ display: "block", fontSize: 24 }}>$30</strong><span>30 days · Monthly</span></button></div>
            <p style={{ color: "#aab6c5" }}>Pay with M-Pesa. Access starts only after PalPluss verifies payment.</p>
            <label htmlFor="predictor-phone" style={{ display: "block", margin: "16px 0 6px" }}>M-Pesa phone number</label>
            <input id="predictor-phone" value={phone} onChange={e => setPhone(e.target.value)} placeholder="07XXXXXXXX" style={{ width: "100%", boxSizing: "border-box", padding: 13, borderRadius: 9, border: "1px solid #34445a", background: "#080f19", color: "white" }} />
            <button disabled={checkoutBusy || !phone.trim()} onClick={subscribe} style={{ width: "100%", marginTop: 14, padding: 14, border: 0, borderRadius: 9, background: "#32c98b", color: "#06130d", fontWeight: 800, opacity: checkoutBusy || !phone.trim() ? .6 : 1 }}>{checkoutBusy ? "Sending M-Pesa prompt…" : `Pay ${plan === "weekly" ? "10" : "30"} and unlock for ${plan === "weekly" ? "7 days" : "30 days"}`}</button>
            <button onClick={loadSubscription} style={{ width: "100%", marginTop: 10, padding: 12, border: "1px solid #34445a", borderRadius: 9, background: "transparent", color: "white" }}>I've paid — check access</button>
          </section>
        ) : (
          <section style={{ background: "#111a27", border: "1px solid #263448", borderRadius: 16, padding: 22 }}>
            <div style={{ color: "#55d6a3", fontWeight: 700 }}>SUBSCRIPTION ACTIVE</div>
            <p style={{ color: "#aab6c5" }}>Access expires: {new Date(subscription.subscription.expiresAt).toLocaleString()}</p>
            <label htmlFor="predictor-asset">Market</label>
            <select id="predictor-asset" value={asset} onChange={e => setAsset(e.target.value)} style={{ display: "block", width: "100%", margin: "8px 0 16px", padding: 12, borderRadius: 9, background: "#080f19", color: "white", border: "1px solid #34445a" }}>
              {ASSETS.map(item => <option key={item}>{item}</option>)}
            </select>
            <button onClick={() => void loadPrediction()} disabled={loading} style={{ padding: 12, border: 0, borderRadius: 9, background: "#32c98b", color: "#06130d", fontWeight: 800 }}>{loading ? "Analysing…" : "Refresh analysis"}</button>
            {prediction?.ready ? (
              <>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(180px,1fr))", gap: 12, marginTop: 18 }}>
                  <article style={{ background: "#080f19", borderRadius: 12, padding: 16 }}><small style={{ color: "#91a4b8" }}>MOST FREQUENT RECENT DIGIT</small><div style={{ fontSize: 34, fontWeight: 800 }}>{prediction.digit.prediction}</div><small>Backtested accuracy: {prediction.digit.accuracy}%</small><small style={{ display: "block", color: "#91a4b8" }}>{prediction.testedPredictions} past predictions tested</small></article>
                  <article style={{ background: "#080f19", borderRadius: 12, padding: 16 }}><small style={{ color: "#91a4b8" }}>EVEN / ODD</small><div style={{ fontSize: 25, fontWeight: 800 }}>{prediction.evenOdd.prediction}</div><small>Backtested accuracy: {prediction.evenOdd.accuracy}%</small><small style={{ display: "block", color: "#91a4b8" }}>{prediction.testedPredictions} past predictions tested</small></article>
                  <article style={{ background: "#080f19", borderRadius: 12, padding: 16 }}><small style={{ color: "#91a4b8" }}>OVER / UNDER</small><div style={{ fontSize: 22, fontWeight: 800 }}>{prediction.overUnder.prediction}</div><small>Backtested accuracy: {prediction.overUnder.accuracy}%</small><small style={{ display: "block", color: "#91a4b8" }}>{prediction.testedPredictions} past predictions tested</small></article>
                </div>
                <h3>Digit frequency</h3>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(5,1fr)", gap: 8 }}>
                  {prediction.counts.map((item: any) => <div key={item.digit} style={{ background: "#080f19", borderRadius: 8, padding: 10, textAlign: "center" }}><strong>{item.digit}</strong><div style={{ color: "#55d6a3" }}>{item.percentage}%</div></div>)}
                </div>
                <p style={{ color: "#aab6c5" }}>Last 20 digits: {prediction.recentDigits.join(" · ")}</p>
                <p style={{ color: "#91a4b8" }}>Sample: {prediction.sampleSize} outcomes · Target accuracy: 60%</p>
                <p style={{ color: "#f4c77b", fontSize: 13 }}>{prediction.disclaimer}</p>
              </>
            ) : prediction && <p style={{ color: "#aab6c5" }}>{prediction.message}</p>}
          </section>
        )}
        {message && <p role="status" style={{ marginTop: 14, color: "#f4c77b" }}>{message}</p>}
        <p style={{ color: "#718297", fontSize: 12, marginTop: 24 }}>Accuracy is calculated from historical walk-forward testing. It can be below or above 60% and does not guarantee future results.</p>
        </>}
      </div>
    </main>
  );
}
