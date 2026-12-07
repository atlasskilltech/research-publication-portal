/**
 * LYRA charts (ATLAS Agent Standard v1 §7: "a chart only when it helps — the
 * agent decides the kind"). Ported from the reference implementation (AILA,
 * ATLAS CRM services/CrmAgentService.js: bestKind / kindFor / fitsKind /
 * wantsVisual / modelChart). PURE — no imports, safe in the browser too.
 *
 *   - The model decides WHETHER to draw and WHICH kind with the show_chart
 *     tool (numbers from tool results only); the kind it picks is used only
 *     when it FITS the data (never a pie of 20 rows or of negatives, never a
 *     line of fewer than 3 points), otherwise the data's own shape decides:
 *     periods over time → line, a share of a whole in ≤ 6 parts → pie,
 *     anything that compares items → bar.
 *   - A grouped data-tool result (one label + numbers) carries a chart OFFER;
 *     it is drawn straight away only when the person asked for a picture
 *     (wantsVisual), otherwise the page shows "Show as chart".
 */

export const KINDS = Object.freeze(["bar", "pie", "line"]);
export const VISUAL_RE = /\b(chart|graph|plot|visual(i[sz]e)?|pie|bar ?chart|line ?chart|trend ?line|diagram|draw|picture)\b|चार्ट|ग्राफ/i;
const PERIOD_RE = /^(\d{4}-\d{2}(-\d{2})?|\d{4}|\d{1,2}[-/ ]\w{3,9}([-/ ]\d{2,4})?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\.?( \d{2,4})?|w(ee)?k\s*\d+|\d{4}-w\d+|(mon|tue|wed|thu|fri|sat|sun)\w*|q[1-4]( \d{2,4})?)$/i;

/** labels / values / trend / multi of a chart block. Pure. */
export function shapeOf(chart) {
  if (!chart) return null;
  return {
    labels: (chart.labels || []).map(String),
    values: (chart.values || []).map((v) => Number(v) || 0),
    trend: chart.metric === "trend",
    multi: Array.isArray(chart.series) && chart.series.length > 1,
  };
}

export function fitsKind(kind, sh) {
  if (!sh || sh.labels.length < 2) return false;
  if (kind === "pie") return !sh.trend && !sh.multi && sh.labels.length <= 8 && sh.values.every((v) => v >= 0) && sh.values.some((v) => v > 0);
  if (kind === "line") return sh.trend || sh.labels.length >= 3;
  return kind === "bar";
}

export function bestKind(sh) {
  if (!sh || sh.labels.length < 2) return "bar";
  const periods = sh.labels.filter((l) => PERIOD_RE.test(String(l).trim())).length;
  if (sh.trend || (sh.labels.length >= 3 && periods >= sh.labels.length * 0.8)) return "line";
  if (fitsKind("pie", sh) && sh.labels.length <= 6) return "pie";
  return "bar";
}

/** The model's chosen kind when it fits this data, else the data's best fit. Pure. */
export function kindFor(sh, chosen) {
  if (KINDS.includes(chosen) && fitsKind(chosen, sh)) return chosen;
  return bestKind(sh);
}

/** Did the person ask for a picture? Pure. */
export const wantsVisual = (question) => VISUAL_RE.test(String(question || ""));

/**
 * The model's own chart (show_chart tool args) → a validated chart, or null.
 * Finite numbers only, labels and values the same length, bounded. Pure.
 */
export function modelChart(c) {
  if (!c || typeof c !== "object") return null;
  const labels = (Array.isArray(c.labels) ? c.labels : []).slice(0, 60).map((x) => String(x == null ? "" : x).slice(0, 60));
  if (labels.length < 1) return null;
  const nums = (arr) => labels.map((_, i) => { const v = Number(Array.isArray(arr) ? arr[i] : NaN); return Number.isFinite(v) ? v : 0; });
  const series = (Array.isArray(c.series) ? c.series : []).slice(0, 6)
    .filter((x) => x && Array.isArray(x.values)).map((x) => ({ label: String(x.label || "").slice(0, 40), values: nums(x.values) }));
  const values = Array.isArray(c.values) && c.values.length ? nums(c.values) : series[0] ? series[0].values : null;
  if (!values) return null;
  const draft = { labels, values, metric: c.trend ? "trend" : "breakdown", series: series.length > 1 ? series : undefined };
  const kind = kindFor(shapeOf(draft), String(c.kind || "").toLowerCase());
  return {
    kind,
    visual: true,
    metric: kind === "line" ? "trend" : "breakdown",
    title: String(c.title || "Chart").slice(0, 120),
    labels,
    values,
    ...(series.length > 1 ? { series } : {}),
    valueLabel: String(c.value_label || c.valueLabel || "").slice(0, 30),
  };
}

const isNum = (v) => v !== null && v !== "" && typeof v !== "boolean" && Number.isFinite(Number(v));

/**
 * A chart OFFER for table rows: the label = the non-numeric columns joined,
 * the value = the first numeric column (prefers count / sum aggregates).
 * Null when the rows are not chartable (< 2 rows, > 60 rows, no number). Pure.
 */
export function chartFromRows(rows, { title = "Chart", visual = false } = {}) {
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > 60) return null;
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r || {})))];
  const numCols = cols.filter((c) => rows.every((r) => r[c] === null || r[c] === undefined || isNum(r[c])) && rows.some((r) => isNum(r[c])));
  const value = numCols.find((c) => /^(count|n|total|sum|avg)/i.test(c)) || numCols[0];
  const labelCols = cols.filter((c) => !numCols.includes(c));
  if (!value || !labelCols.length || labelCols.length > 3) return null;
  const labels = rows.map((r) => labelCols.map((c) => (r[c] === null || r[c] === undefined ? "—" : String(r[c]))).join(" · ").slice(0, 60));
  const values = rows.map((r) => Number(r[value]) || 0);
  const sh = { labels, values, trend: false, multi: false };
  return { kind: bestKind(sh), visual: !!visual, metric: "breakdown", title: String(title).slice(0, 120), labels, values, valueLabel: value };
}
