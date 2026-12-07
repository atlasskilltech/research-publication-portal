/**
 * LYRA knowledge — searches the portal's OWN documentation so LYRA explains
 * how the portal works from the docs (and cites them) instead of guessing
 * (ATLAS Agent Standard v1 §6).
 *
 * Index: the root *.md files (requirements and role matrix, architecture,
 * roadmap, open questions, email / Google sign-in / MySQL guides …) and
 * docs/*.md, split into sections at headings. Built lazily once per process.
 * Scoring is a small BM25 over title (×3) + body. A search returns bounded
 * EXCERPTS, never whole files.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";

export const EXCERPT_MAX = 1600;
const STOP = new Set("a an the and or of to in on for is are be by with as at it this that from what how when who why which do does can i my me you your we our".split(" "));

export const tokens = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, " ").split(" ").filter((t) => t.length > 1 && !STOP.has(t));

/** Markdown text → sections [{ title, body }]. Pure. */
export function splitSections(file, text) {
  const out = [];
  let title = file;
  let buf = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    if (body) out.push({ file, title, body });
    buf = [];
  };
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^(#{1,4})\s+(.*)$/.exec(line);
    if (m) { flush(); title = m[2].trim(); } else buf.push(line);
  }
  flush();
  return out;
}

export function buildIndex(sections) {
  const docs = sections.map((s) => {
    const tt = tokens(s.title);
    const bt = tokens(s.body);
    const tf = new Map();
    for (const t of tt) tf.set(t, (tf.get(t) || 0) + 3);
    for (const t of bt) tf.set(t, (tf.get(t) || 0) + 1);
    return { ...s, tf, len: tt.length * 3 + bt.length };
  });
  const df = new Map();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avg = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length);
  return { docs, df, avg, n: docs.length };
}

/** The densest EXCERPT_MAX window of a body around the query terms. */
function excerpt(body, terms) {
  if (body.length <= EXCERPT_MAX) return body;
  const low = body.toLowerCase();
  let best = 0, bestScore = -1;
  for (let i = 0; i < body.length; i += 200) {
    const w = low.slice(i, i + EXCERPT_MAX);
    const sc = terms.reduce((a, t) => a + (w.split(t).length - 1), 0);
    if (sc > bestScore) { bestScore = sc; best = i; }
  }
  return (best ? "…" : "") + body.slice(best, best + EXCERPT_MAX) + (best + EXCERPT_MAX < body.length ? "…" : "");
}

export function search(index, query, limit = 4) {
  const terms = [...new Set(tokens(query))];
  if (!terms.length) return [];
  const k1 = 1.2, b = 0.75;
  const scored = index.docs.map((d) => {
    let s = 0;
    for (const t of terms) {
      const f = d.tf.get(t);
      if (!f) continue;
      const idf = Math.log(1 + (index.n - index.df.get(t) + 0.5) / (index.df.get(t) + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / index.avg)));
    }
    return { d, s };
  }).filter((x) => x.s > 0).sort((a, b2) => b2.s - a.s).slice(0, Math.min(8, Math.max(1, limit)));
  return scored.map(({ d, s }) => ({ source: d.file, section: d.title, score: Math.round(s * 100) / 100, excerpt: excerpt(d.body, terms) }));
}

const KEY = Symbol.for("rpp.lyra.knowledge");

/** Docs folder files (root *.md + docs/*.md). */
export function docFiles(root = process.cwd()) {
  const out = [];
  try { for (const f of readdirSync(root)) if (/\.md$/i.test(f)) out.push(f); } catch { /* none */ }
  const docs = path.join(root, "docs");
  if (existsSync(docs)) for (const f of readdirSync(docs)) if (/\.md$/i.test(f)) out.push(`docs/${f}`);
  return [...new Set(out)].filter((f) => /\.md$/i.test(f)).sort();
}

export function knowledgeIndex(root = process.cwd()) {
  if (globalThis[KEY]) return globalThis[KEY];
  const sections = [];
  for (const f of docFiles(root)) {
    try {
      const text = readFileSync(path.join(root, f), "utf8");
      if (text.length < 1_500_000) sections.push(...splitSections(f, text));
    } catch { /* unreadable file → skipped */ }
  }
  globalThis[KEY] = buildIndex(sections);
  return globalThis[KEY];
}

export function searchDocs(query, { limit = 4, root } = {}) {
  return search(knowledgeIndex(root), query, limit);
}

/** Read one doc file by name (only files the index lists). */
export function readDoc(name, root = process.cwd()) {
  const f = docFiles(root).find((x) => x === name);
  if (!f) return null;
  return readFileSync(path.join(root, f), "utf8");
}
