"use client";

/**
 * LyraChart — draws a LYRA chart block (lib/lyraChat/charts.mjs) as SVG:
 * bar (one or several series), pie (a share of a whole) or line (change over
 * time). No chart library, no network. The kind was decided server-side.
 */
const PALETTE = ["#1f3a8a", "#0e9f6e", "#d97706", "#7c3aed", "#db2777", "#0891b2"];
const fmt = (n) => (Math.abs(n) >= 1000 ? Number(n).toLocaleString("en-IN") : String(Math.round(n * 100) / 100));
const short = (s, n = 14) => (String(s).length > n ? `${String(s).slice(0, n - 1)}…` : String(s));

function seriesOf(chart) {
  if (Array.isArray(chart.series) && chart.series.length > 1) return chart.series;
  return [{ label: chart.valueLabel || "Value", values: chart.values || [] }];
}

function Legend({ items }) {
  return (
    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted">
      {items.map((it, i) => (
        <span key={i} className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: PALETTE[i % PALETTE.length] }} />{it}</span>
      ))}
    </div>
  );
}

function Bar({ chart }) {
  const series = seriesOf(chart);
  const labels = chart.labels || [];
  const max = Math.max(1, ...series.flatMap((s) => s.values.map((v) => Math.max(0, v))));
  const min = Math.min(0, ...series.flatMap((s) => s.values));
  const W = Math.max(320, labels.length * series.length * 22 + 60);
  const H = 220;
  const pad = { l: 44, b: 46, t: 10, r: 8 };
  const ih = H - pad.t - pad.b;
  const span = max - min || 1;
  const y = (v) => pad.t + ih * (1 - (v - min) / span);
  const gw = (W - pad.l - pad.r) / Math.max(1, labels.length);
  const bw = Math.max(4, Math.min(36, (gw * 0.8) / series.length));
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={chart.title}>
        {[0, 0.5, 1].map((f) => { const v = min + span * f; return <g key={f}><line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#e5e7eb" /><text x={pad.l - 4} y={y(v) + 3} fontSize="9" textAnchor="end" fill="#6b7280">{fmt(v)}</text></g>; })}
        {labels.map((l, i) => (
          <g key={i}>
            {series.map((s, k) => {
              const v = s.values[i] || 0;
              const x = pad.l + gw * i + (gw - bw * series.length) / 2 + bw * k;
              return <rect key={k} x={x} y={Math.min(y(v), y(0))} width={bw - 1} height={Math.abs(y(v) - y(0)) || 1} fill={PALETTE[k % PALETTE.length]}><title>{`${l} · ${s.label}: ${fmt(v)}`}</title></rect>;
            })}
            <text x={pad.l + gw * i + gw / 2} y={H - pad.b + 12} fontSize="9" textAnchor="end" fill="#374151" transform={`rotate(-35 ${pad.l + gw * i + gw / 2} ${H - pad.b + 12})`}>{short(l)}</text>
          </g>
        ))}
      </svg>
      {series.length > 1 && <Legend items={series.map((s) => s.label)} />}
    </div>
  );
}

function Line({ chart }) {
  const series = seriesOf(chart);
  const labels = chart.labels || [];
  const all = series.flatMap((s) => s.values);
  const max = Math.max(1, ...all);
  const min = Math.min(0, ...all);
  const W = Math.max(320, labels.length * 40 + 60);
  const H = 220;
  const pad = { l: 44, b: 46, t: 10, r: 12 };
  const ih = H - pad.t - pad.b;
  const span = max - min || 1;
  const y = (v) => pad.t + ih * (1 - (v - min) / span);
  const x = (i) => pad.l + ((W - pad.l - pad.r) * i) / Math.max(1, labels.length - 1);
  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={chart.title}>
        {[0, 0.5, 1].map((f) => { const v = min + span * f; return <g key={f}><line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#e5e7eb" /><text x={pad.l - 4} y={y(v) + 3} fontSize="9" textAnchor="end" fill="#6b7280">{fmt(v)}</text></g>; })}
        {series.map((s, k) => (
          <g key={k}>
            <polyline fill="none" stroke={PALETTE[k % PALETTE.length]} strokeWidth="2" points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")} />
            {s.values.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={PALETTE[k % PALETTE.length]}><title>{`${labels[i]} · ${s.label}: ${fmt(v)}`}</title></circle>)}
          </g>
        ))}
        {labels.map((l, i) => <text key={i} x={x(i)} y={H - pad.b + 12} fontSize="9" textAnchor="end" fill="#374151" transform={`rotate(-35 ${x(i)} ${H - pad.b + 12})`}>{short(l)}</text>)}
      </svg>
      {series.length > 1 && <Legend items={series.map((s) => s.label)} />}
    </div>
  );
}

function Pie({ chart }) {
  const vals = (chart.values || []).map((v) => Math.max(0, Number(v) || 0));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  const R = 80, C = 90;
  let a0 = -Math.PI / 2;
  const arcs = vals.map((v, i) => {
    const a1 = a0 + (2 * Math.PI * v) / total;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = v >= total ? `M ${C} ${C - R} A ${R} ${R} 0 1 1 ${C - 0.01} ${C - R} Z` : `M ${C} ${C} L ${C + R * Math.cos(a0)} ${C + R * Math.sin(a0)} A ${R} ${R} 0 ${large} 1 ${C + R * Math.cos(a1)} ${C + R * Math.sin(a1)} Z`;
    a0 = a1;
    return <path key={i} d={p} fill={PALETTE[i % PALETTE.length]} stroke="#fff"><title>{`${chart.labels[i]}: ${fmt(v)} (${Math.round((v / total) * 100)}%)`}</title></path>;
  });
  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label={chart.title}>{arcs}</svg>
      <Legend items={(chart.labels || []).map((l, i) => `${l}: ${fmt(vals[i])} (${Math.round((vals[i] / total) * 100)}%)`)} />
    </div>
  );
}

export default function LyraChart({ chart }) {
  if (!chart || !Array.isArray(chart.labels) || !chart.labels.length) return null;
  const Kind = chart.kind === "pie" ? Pie : chart.kind === "line" ? Line : Bar;
  return (
    <figure className="mt-2 rounded-lg border border-line bg-white p-3">
      <figcaption className="mb-2 text-xs font-semibold text-muted">{chart.title}{chart.valueLabel && chart.kind !== "pie" ? ` · ${chart.valueLabel}` : ""}</figcaption>
      <Kind chart={chart} />
    </figure>
  );
}
