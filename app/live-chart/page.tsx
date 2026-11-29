"use client";

import { useEffect, useMemo, useState } from "react";

type Tick = { time: number; price: number };

const SYMBOL = "R_10";
const WINDOW_MS = 60_000;
const WIDTH = 900;
const HEIGHT = 420;
const PAD = { top: 24, right: 92, bottom: 34, left: 18 };

export default function LiveChartPage() {
  const [ticks, setTicks] = useState<Tick[]>([]);
  const [status, setStatus] = useState("Connecting to live market…");
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let disposed = false;
    const socket = new WebSocket(
      "wss://api.derivws.com/trading/v1/options/ws/public"
    );

    socket.addEventListener("open", () => {
      if (disposed) return;
      setStatus("Subscribing to live feed");
      socket.send(JSON.stringify({ ticks: SYMBOL, subscribe: 1 }));
    });

    socket.addEventListener("message", (event) => {
      if (disposed) return;
      try {
        const message = JSON.parse(String(event.data));
        if (message.error) {
          setError(message.error.message || "Live market feed unavailable.");
          setStatus("Feed error");
          return;
        }
        if (message.msg_type !== "tick" || !message.tick) return;
        if (message.tick.symbol && message.tick.symbol !== SYMBOL) return;

        const price = Number(message.tick.quote);
        if (!Number.isFinite(price)) return;
        const epoch = Number(message.tick.epoch);
        const time = Number.isFinite(epoch) ? epoch * 1000 : Date.now();
        const cutoff = time - WINDOW_MS;

        setTicks((current) => [
          ...current.filter((tick) => tick.time >= cutoff),
          { time, price },
        ].slice(-240));
        setError("");
        setStatus("Live market data");
      } catch {
        setError("Could not read the live market message.");
      }
    });

    socket.addEventListener("error", () => {
      if (!disposed) {
        setStatus("Connection error");
        setError("Could not connect to the live market feed.");
      }
    });

    socket.addEventListener("close", () => {
      if (!disposed) setStatus("Feed disconnected");
    });

    return () => {
      disposed = true;
      socket.close();
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const visibleTicks = useMemo(
    () => ticks.filter((tick) => tick.time >= now - WINDOW_MS),
    [ticks, now]
  );
  const latest = visibleTicks[visibleTicks.length - 1];
  const chart = useMemo(() => {
    if (visibleTicks.length < 2) return null;

    const values = visibleTicks.map((tick) => tick.price);
    const rawMin = Math.min(...values);
    const rawMax = Math.max(...values);
    const padding = Math.max((rawMax - rawMin) * 0.12, Math.abs(rawMax) * 0.000002, 0.000001);
    const min = rawMin - padding;
    const max = rawMax + padding;
    const range = max - min || 1;
    const plotWidth = WIDTH - PAD.left - PAD.right;
    const plotHeight = HEIGHT - PAD.top - PAD.bottom;
    const start = visibleTicks[0].time;
    const duration = Math.max(now - start, 1);
    const points = visibleTicks.map((tick) => ({
      x: PAD.left + ((tick.time - start) / duration) * plotWidth,
      y: PAD.top + ((max - tick.price) / range) * plotHeight,
    }));
    const line = points.map((point, index) =>
      `${index === 0 ? "M" : "L"} ${point.x.toFixed(2)} ${point.y.toFixed(2)}`
    ).join(" ");
    const bottom = HEIGHT - PAD.bottom;
    const area = `${line} L ${points[points.length - 1].x.toFixed(2)} ${bottom} L ${points[0].x.toFixed(2)} ${bottom} Z`;

    return { min, max, points, line, area, plotHeight, bottom };
  }, [visibleTicks, now]);

  return (
    <main className="live-chart-page">
      <header className="chart-header">
        <div>
          <a href="/">← AUREVEX</a>
          <h1>Volatility 10 Index</h1>
          <p>One-minute rolling view · live market ticks</p>
        </div>
        <div className="live-status">
          <span className={status === "Live market data" ? "live-dot" : "live-dot idle"} />
          {status}
        </div>
      </header>

      <section className="chart-panel" aria-label="Live market chart">
        <div className="quote-row">
          <div>
            <span>LIVE QUOTE</span>
            <strong>{latest ? latest.price.toFixed(2) : "Waiting for ticks…"}</strong>
          </div>
          <span className="symbol">{SYMBOL}</span>
        </div>
        {chart ? (
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Live price line chart">
            <defs>
              <linearGradient id="price-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#35dba5" stopOpacity=".24" />
                <stop offset="100%" stopColor="#35dba5" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[0, 1, 2, 3, 4].map((row) => {
              const y = PAD.top + (chart.plotHeight * row) / 4;
              const price = chart.max - ((chart.max - chart.min) * row) / 4;
              return (
                <g key={row}>
                  <line x1={PAD.left} x2={WIDTH - PAD.right + 8} y1={y} y2={y} className="grid-line" />
                  <text x={WIDTH - PAD.right + 14} y={y + 4} className="axis-label">{price.toFixed(2)}</text>
                </g>
              );
            })}
            <path d={chart.area} fill="url(#price-fill)" />
            <path d={chart.line} className="price-line" />
            <line x1={PAD.left} x2={WIDTH - PAD.right + 8} y1={chart.points[chart.points.length - 1].y} y2={chart.points[chart.points.length - 1].y} className="current-guide" />
            <circle cx={chart.points[chart.points.length - 1].x} cy={chart.points[chart.points.length - 1].y} r="5" className="current-point" />
            <text x={PAD.left} y={HEIGHT - 10} className="axis-label">{new Date(visibleTicks[0].time).toLocaleTimeString()}</text>
            <text x={WIDTH - PAD.right} y={HEIGHT - 10} textAnchor="end" className="axis-label">NOW</text>
          </svg>
        ) : (
          <div className="waiting">{error || "Waiting for live Deriv tick data…"}</div>
        )}
        {error && chart && <p className="chart-error">{error}</p>}
      </section>

      <p className="disclaimer">Prices are streamed from the selected market feed. This chart does not generate or predict prices.</p>

      <style jsx>{`
        * { box-sizing: border-box; }
        .live-chart-page { min-height: 100dvh; padding: 28px; color: #e8eef8; background: #080d18; font-family: system-ui, sans-serif; }
        .chart-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; max-width: 1180px; margin: 0 auto 22px; }
        .chart-header a { color: #9caec7; text-decoration: none; font-size: 13px; }
        h1 { margin: 12px 0 4px; font-size: clamp(20px, 3vw, 30px); }
        .chart-header p, .disclaimer { margin: 0; color: #91a0b7; font-size: 13px; }
        .live-status { display: flex; align-items: center; gap: 9px; color: #a9bad0; font-size: 13px; }
        .live-dot { width: 9px; height: 9px; border-radius: 50%; background: #35dba5; box-shadow: 0 0 12px #35dba5; }
        .live-dot.idle { background: #f0b84b; box-shadow: 0 0 10px #f0b84b; }
        .chart-panel { max-width: 1180px; margin: auto; padding: 20px; border: 1px solid #263448; border-radius: 14px; background: #0c1422; }
        .quote-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
        .quote-row div { display: flex; flex-direction: column; gap: 5px; }
        .quote-row div span { color: #8c9bb2; font-size: 10px; letter-spacing: 1px; }
        .quote-row strong { color: #35dba5; font-size: 24px; font-variant-numeric: tabular-nums; }
        .symbol { padding: 6px 9px; border: 1px solid #31425a; border-radius: 6px; color: #adbbce; font-size: 11px; }
        svg { display: block; width: 100%; height: auto; min-height: 260px; overflow: visible; }
        .grid-line { stroke: #243248; stroke-dasharray: 4 6; }
        .axis-label { fill: #8797ae; font-size: 11px; }
        .price-line { fill: none; stroke: #35dba5; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
        .current-guide { stroke: #35dba5; stroke-dasharray: 3 5; opacity: .48; }
        .current-point { fill: #35dba5; stroke: #d7fff1; stroke-width: 2; }
        .waiting { min-height: 300px; display: grid; place-items: center; color: #9cabc0; }
        .chart-error { color: #ff8ba8; font-size: 12px; }
        .disclaimer { max-width: 1180px; margin: 14px auto; font-size: 11px; }
        @media (max-width: 600px) { .live-chart-page { padding: 18px 10px; } .chart-header { align-items: flex-start; flex-direction: column; } .chart-panel { padding: 10px; } svg { min-height: 230px; } }
      `}</style>
    </main>
  );
}
