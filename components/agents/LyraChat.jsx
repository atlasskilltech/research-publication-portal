"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import LyraAvatar from "@/components/agents/LyraAvatar";
import Icon from "@/components/ui/Icon";
import Button from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { capture, speakable, sentences, voiceCfg, STATE_LABEL, VOICE_ERRORS } from "@/components/agents/svap";
import LyraChart from "@/components/agents/LyraChart";
import LyraMissions from "@/components/agents/LyraMissions";
import { readAttachment, ACCEPT as FILE_ACCEPT } from "@/components/agents/fileReader";

/**
 * LyraChat — the in-app LYRA agent (ATLAS Agent Standard v1).
 *
 *   - Chat | Agent switch (remembered per user on this device, sent with every
 *     question as `mode`; the server enforces it). Chat is read-only; a "do it"
 *     request answers with a "Switch to Agent mode" button that re-asks.
 *   - Text | Talk (SVAP v1.0): mic button, Space to talk (not while typing in a
 *     non-empty box), Esc stops / ends, silence auto-send, low-confidence text
 *     goes to the box, barge-in, four states on one indicator with a label.
 *     Talk speaks every answer (server voice, device-voice fallback) and
 *     re-opens the mic.
 *   - Proposals are cards with Confirm / Cancel; a voice proposal is read back
 *     and waits for a spoken / clicked "yes".
 *   - Tables page with "Load more" and export every row to CSV.
 *   - Attachments (CSV, text, JSON, Markdown, Excel, Word, PDF) are sent as
 *     data — Word / PDF are read in the browser (fileReader.js), only the text
 *     goes up; a scanned PDF goes as page images.
 *   - Charts: LYRA draws one when it helps (it picks bar / pie / line); a
 *     grouped table offers "Show as chart".
 *   - Missions panel: the person's scheduled missions / watchers and their
 *     results (the in-app inbox).
 */

const MODE_KEY = (u) => `lyra:mode:${u}`;
const TALK_KEY = (u) => `lyra:talk:${u}`;
const STATE_DOT = { idle: "bg-muted", listening: "bg-danger animate-pulse", thinking: "bg-warn animate-pulse", speaking: "bg-ok animate-pulse" };
const FILE_TEXT_MAX = 400_000;

const store = {
  get(k, d) { try { const v = window.localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { window.localStorage.setItem(k, v); } catch { /* private mode */ } },
};

// ---- tiny Markdown renderer (React elements only, never raw HTML) ----
function inline(text, key) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (/^\*\*[^*]+\*\*$/.test(p)) return <strong key={`${key}-${i}`}>{p.slice(2, -2)}</strong>;
    if (/^`[^`]+`$/.test(p)) return <code key={`${key}-${i}`} className="rounded bg-soft-2 px-1 text-[0.9em]">{p.slice(1, -1)}</code>;
    return p;
  });
}

function Markdown({ text }) {
  const lines = String(text || "").split(/\r?\n/);
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*\|.*\|\s*$/.test(l) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
      const cells = (row) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(l);
      const body = [];
      i += 2;
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) body.push(cells(lines[i++]));
      out.push(
        <div key={`t${i}`} className="my-2 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead><tr>{head.map((h, k) => <th key={k} className="border border-line bg-soft px-2 py-1 text-left font-semibold">{inline(h, `h${k}`)}</th>)}</tr></thead>
            <tbody>{body.map((r, ri) => <tr key={ri}>{r.map((c, k) => <td key={k} className="whitespace-normal break-words border border-line px-2 py-1 align-top">{inline(c, `c${ri}${k}`)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*[-*•]\s+/.test(l)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*•]\s+/, ""));
      out.push(<ul key={`u${i}`} className="my-1 list-disc pl-5">{items.map((t, k) => <li key={k}>{inline(t, `li${i}${k}`)}</li>)}</ul>);
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(l)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ""));
      out.push(<ol key={`o${i}`} className="my-1 list-decimal pl-5">{items.map((t, k) => <li key={k}>{inline(t, `ol${i}${k}`)}</li>)}</ol>);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) { out.push(<p key={`h${i}`} className="mt-2 font-bold">{inline(h[2], `hd${i}`)}</p>); i++; continue; }
    if (l.trim()) out.push(<p key={`p${i}`} className="my-1">{inline(l, `p${i}`)}</p>);
    i++;
  }
  return <div className="text-sm leading-relaxed text-ink">{out}</div>;
}

// ---- CSV ----
const csvCell = (v) => {
  const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function downloadCsv(rows, name) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${String(name || "lyra-export").replace(/[^\w.-]+/g, "_")}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function TableBlock({ block }) {
  const [showChart, setShowChart] = useState(!!block.chart?.visual);
  const [rows, setRows] = useState(block.rows || []);
  const [next, setNext] = useState(block.nextSkip);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const cols = [...new Set(rows.slice(0, 200).flatMap((r) => Object.keys(r)))];
  const page = async (offset) => {
    const r = await fetch("/api/lyra/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...block.args, offset }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Could not load more rows.");
    return d;
  };
  const more = async () => {
    setBusy("more"); setErr("");
    try { const d = await page(next); setRows((x) => [...x, ...d.rows]); setNext(d.nextSkip); } catch (e) { setErr(e.message); } finally { setBusy(""); }
  };
  const all = async () => {
    setBusy("all"); setErr("");
    try {
      let acc = [...rows];
      let n = next;
      while (n !== null && n !== undefined) { const d = await page(n); acc = acc.concat(d.rows); n = d.nextSkip; }
      setRows(acc); setNext(null);
      downloadCsv(acc, block.table);
    } catch (e) { setErr(e.message); } finally { setBusy(""); }
  };
  return (
    <div className="mt-2 rounded-lg border border-line bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <p className="text-xs font-semibold text-muted">{block.title} · {rows.length.toLocaleString("en-IN")} row{rows.length === 1 ? "" : "s"}{next !== null && next !== undefined ? " (more available)" : ""}</p>
        <div className="flex gap-1.5">
          {block.chart && <Button size="sm" variant="outline" onClick={() => setShowChart((v) => !v)} aria-pressed={showChart}>{showChart ? "Hide chart" : "Show as chart"}</Button>}
          {next !== null && next !== undefined && <Button size="sm" variant="outline" onClick={more} disabled={!!busy}>{busy === "more" ? "Loading…" : "Load more"}</Button>}
          <Button size="sm" variant="outline" onClick={() => downloadCsv(rows, block.table)} disabled={!rows.length}><Icon name="download" size={14} /> CSV</Button>
          {next !== null && next !== undefined && <Button size="sm" variant="outline" onClick={all} disabled={!!busy}>{busy === "all" ? "Exporting…" : "Export all"}</Button>}
        </div>
      </div>
      {showChart && block.chart && <div className="px-3"><LyraChart chart={block.chart} /></div>}
      <div className="max-h-96 overflow-auto">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 bg-soft"><tr>{cols.map((c) => <th key={c} className="border-b border-line px-2 py-1 text-left font-semibold">{c}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i} className="odd:bg-white even:bg-soft/50">{cols.map((c) => <td key={c} className="whitespace-normal break-words border-b border-line px-2 py-1 align-top">{r[c] === null || r[c] === undefined ? "—" : typeof r[c] === "object" ? JSON.stringify(r[c]) : String(r[c])}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {err && <p className="px-3 py-2 text-xs text-danger">{err}</p>}
    </div>
  );
}

function ActionCard({ block, onDecide }) {
  const [busy, setBusy] = useState("");
  const status = block.status;
  const open = status === "proposed";
  const tone = status === "done" ? "border-ok/40 bg-ok-soft" : status === "failed" ? "border-danger/40 bg-danger-soft" : status === "cancelled" || status === "expired" ? "border-line bg-soft" : "border-warn/40 bg-warn-soft";
  return (
    <div className={cn("mt-2 rounded-lg border p-3", tone)} role="group" aria-label="Prepared change">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{open ? "Waiting for your confirmation" : `Change ${status}`}{block.autoRun ? " · ran automatically (Full access)" : ""}</p>
      <p className="mt-1 text-sm font-semibold text-ink">{block.summary}</p>
      {block.error && <p className="mt-1 text-xs text-danger">{block.error}</p>}
      {open && (
        <div className="mt-2 flex gap-2">
          <Button size="sm" onClick={async () => { setBusy("c"); await onDecide(block, "confirm"); setBusy(""); }} disabled={!!busy}>{busy === "c" ? "Running…" : "Confirm"}</Button>
          <Button size="sm" variant="outline" onClick={async () => { setBusy("x"); await onDecide(block, "cancel"); setBusy(""); }} disabled={!!busy}>Cancel</Button>
        </div>
      )}
    </div>
  );
}

export default function LyraChat({ user, policy, voice: voiceConfig, observations = [], llm = false, isAdmin = false, fullAccess = false, initialPanel = null, unseenMissions = 0 }) {
  const cfg = voiceCfg(voiceConfig);
  const canAct = !!policy?.actions;
  const [mode, setMode] = useState("chat");
  const [talk, setTalk] = useState(false);
  const [state, setState] = useState("idle"); // idle | listening | thinking | speaking
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [interim, setInterim] = useState("");
  const [notice, setNotice] = useState("");
  const [files, setFiles] = useState([]);
  const [panel, setPanel] = useState(initialPanel === "missions" ? "missions" : null);
  const [unseen, setUnseen] = useState(unseenMissions);
  const capRef = useRef(null);
  const bargeRef = useRef(null);
  const audioRef = useRef(null);
  const speakTokenRef = useRef(0);
  const abortRef = useRef(null);
  const listRef = useRef(null);
  const boxRef = useRef(null);
  const stateRef = useRef("idle");
  const talkRef = useRef(false);
  const modeRef = useRef("chat");
  const spokenRef = useRef("");
  stateRef.current = state;
  talkRef.current = talk;
  modeRef.current = mode;

  useEffect(() => {
    setMode(canAct && store.get(MODE_KEY(user.email), "chat") === "agent" ? "agent" : "chat");
    setTalk(store.get(TALK_KEY(user.email), "text") === "talk");
  }, [user.email, canAct]);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" }); }, [messages, interim]);

  const chooseMode = (m) => { if (m === "agent" && !canAct) return; setMode(m); store.set(MODE_KEY(user.email), m); };
  const chooseTalk = (t) => { setTalk(t); store.set(TALK_KEY(user.email), t ? "talk" : "text"); if (!t) stopSpeaking(); };

  // ---------------- speech output ----------------
  const stopSpeaking = useCallback(() => {
    speakTokenRef.current++;
    try { audioRef.current?.pause(); } catch { /* ignore */ }
    audioRef.current = null;
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    bargeRef.current?.cancel?.();
    bargeRef.current = null;
    if (stateRef.current === "speaking") setState("idle");
  }, []);

  const deviceVoice = () => {
    const vs = window.speechSynthesis?.getVoices?.() || [];
    const pick = (re) => vs.find((v) => re.test(`${v.lang} ${v.name}`));
    return pick(/en-IN.*(female|neerja|heera|veena|kalpana)/i) || pick(/(neerja|heera|veena|kalpana)/i) || pick(/en-IN/i) || pick(/hi-IN/i) || pick(/en-GB.*female/i) || null;
  };

  const speakOne = (text, token) => new Promise((resolve) => {
    if (token !== speakTokenRef.current) return resolve(false);
    const viaDevice = () => {
      if (!window.speechSynthesis) return resolve(true);
      const u = new SpeechSynthesisUtterance(text);
      const v = deviceVoice();
      if (v) u.voice = v;
      u.lang = v?.lang || cfg.defaultLocale;
      u.rate = cfg.ttsRate;
      u.onend = () => resolve(true);
      u.onerror = () => resolve(true);
      window.speechSynthesis.speak(u);
    };
    if (!cfg.serverVoice) return viaDevice();
    fetch("/api/lyra/speak", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, rate: cfg.ttsRate }) })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("tts"))))
      .then((blob) => {
        if (token !== speakTokenRef.current) return resolve(false);
        const url = URL.createObjectURL(blob);
        const a = new Audio(url);
        audioRef.current = a;
        a.onended = () => { URL.revokeObjectURL(url); resolve(true); };
        a.onerror = () => { URL.revokeObjectURL(url); viaDevice(); };
        a.play().catch(() => viaDevice());
      })
      .catch(viaDevice);
  });

  const isEcho = (heard) => {
    const said = new Set(spokenRef.current.toLowerCase().split(/\W+/).filter((w) => w.length > 2));
    const words = String(heard).toLowerCase().split(/\W+/).filter((w) => w.length > 2);
    if (!words.length) return true;
    return words.filter((w) => said.has(w)).length / words.length > 0.6;
  };

  const speak = async (text) => {
    const clean = speakable(text, cfg);
    if (!clean) return;
    stopSpeaking();
    const token = speakTokenRef.current;
    spokenRef.current = clean;
    setState("speaking");
    // Barge-in: while LYRA speaks, a recogniser listens; speech that is not her own echo stops her.
    if (talkRef.current) {
      bargeRef.current = capture({
        cfg, autoSend: true, noSpeechMs: cfg.maxUtteranceMs,
        onInterim: (t) => { if (stateRef.current === "speaking" && t.split(/\s+/).length >= 2 && !isEcho(t)) { speakTokenRef.current++; try { audioRef.current?.pause(); } catch { /* */ } try { window.speechSynthesis?.cancel(); } catch { /* */ } setState("listening"); setInterim(t); } },
        onFinal: (t, info) => { bargeRef.current = null; if (!isEcho(t)) handleHeard(t, info); },
        onEnd: () => { if (bargeRef.current) bargeRef.current = null; },
      });
    }
    for (const s of sentences(clean)) {
      const ok = await speakOne(s, token);
      if (!ok || token !== speakTokenRef.current) return;
    }
    if (token !== speakTokenRef.current) return;
    bargeRef.current?.cancel?.();
    bargeRef.current = null;
    setState("idle");
    if (talkRef.current) setTimeout(() => { if (stateRef.current === "idle" && talkRef.current) listen(true); }, 250);
  };

  // ---------------- asking ----------------
  const send = async (text, { voice = false, forceMode = null } = {}) => {
    const q = String(text || "").trim();
    if (!q || stateRef.current === "thinking") return;
    setInput(""); setInterim(""); setNotice("");
    const useMode = forceMode || modeRef.current;
    const history = messages.filter((m) => m.role === "user" || m.role === "assistant").slice(-12).map((m) => ({ role: m.role, content: m.content }));
    const sent = files;
    setFiles([]);
    setMessages((x) => [...x, { role: "user", content: q, files: sent.map((f) => f.name) }]);
    setState("thinking");
    const ctl = new AbortController();
    abortRef.current = ctl;
    try {
      const r = await fetch("/api/lyra/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: ctl.signal,
        body: JSON.stringify({ question: q, history, mode: useMode, voice, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, files: sent }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "LYRA could not answer just now.");
      const answer = [d.greeting && !String(d.answer).startsWith(d.greeting.replace(/!$/, "")) ? d.greeting : null, d.answer].filter(Boolean).join("\n\n");
      setMessages((x) => [...x, { role: "assistant", content: answer, blocks: d.blocks || [], needsAgent: d.needsAgent, question: q, readOnlyRole: d.readOnlyRole, note: d.note }]);
      setState("idle");
      if (voice || talkRef.current) speak(d.speech || answer);
    } catch (e) {
      setState("idle");
      if (e?.name === "AbortError") { setNotice("Stopped."); return; }
      setMessages((x) => [...x, { role: "assistant", content: e.message || "Something went wrong.", error: true }]);
      setInput(q);
    } finally {
      abortRef.current = null;
    }
  };

  const decide = async (block, op) => {
    try {
      const r = await fetch(`/api/lyra/actions/${block.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op }) });
      const d = await r.json().catch(() => ({}));
      const upd = r.ok ? { ...block, ...d, status: d.status || (op === "cancel" ? "cancelled" : block.status) } : { ...block, status: "failed", error: d.error || "Could not complete that." };
      setMessages((x) => x.map((m) => (m.blocks ? { ...m, blocks: m.blocks.map((b) => (b.id === block.id ? upd : b)) } : m)));
      if (talkRef.current) speak(upd.status === "done" ? `Done. ${block.summary}` : upd.status === "cancelled" ? "Cancelled." : upd.error || "That didn't go through.");
    } catch { setNotice("Could not reach the server."); }
  };

  // ---------------- listening ----------------
  const handleHeard = (text, info = {}) => {
    setInterim("");
    if (/^(stop|cancel|ruko|bas)$/i.test(text.trim())) { setState("idle"); return; }
    if (info.lowConfidence) {
      setInput(text);
      setState("idle");
      setNotice("I'm not sure I heard that right — check the text and press Enter, or say it again.");
      boxRef.current?.focus();
      return;
    }
    send(text, { voice: true });
  };

  const listen = (auto = false) => {
    if (capRef.current?.on?.()) return;
    stopSpeaking();
    setNotice("");
    const c = capture({
      cfg,
      noSpeechMs: auto ? cfg.sessionIdleMs : cfg.noSpeechMs,
      onStart: () => setState("listening"),
      onInterim: (t) => setInterim(t),
      onFinal: (t, info) => handleHeard(t, info),
      onNoSpeech: () => { setState("idle"); setInterim(""); setNotice(auto ? "Voice conversation ended — press Space to talk again." : "Didn't catch that — press Space to try again."); },
      onError: (code) => { setState("idle"); setNotice(VOICE_ERRORS[code] || VOICE_ERRORS.stt); },
      onEnd: (info) => { capRef.current = null; if (info?.reason === "cancel" || info?.reason === "detach") { setState("idle"); if (info.reason === "detach" && info.text) setInput(info.text); setInterim(""); } },
    });
    capRef.current = c;
  };

  const escape = () => {
    if (capRef.current?.on?.()) { capRef.current.cancel(); setNotice("Cancelled — press Space to talk, or Esc again to end."); return; }
    if (stateRef.current === "thinking") { abortRef.current?.abort(); }
    stopSpeaking();
    setState("idle");
    setInterim("");
    if (talkRef.current) setNotice("Voice conversation ended.");
  };

  // Space to talk / send now / barge in; Esc stops / ends.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") { escape(); return; }
      if (e.key !== " " || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (typing && String(t.value || "").trim()) return; // typing a question: Space is a space
      if (t && (t.tagName === "BUTTON" || t.tagName === "A" || t.tagName === "SELECT")) return;
      e.preventDefault();
      if (capRef.current?.on?.()) { capRef.current.sendNow(); return; }
      if (stateRef.current === "speaking") { stopSpeaking(); listen(); return; }
      if (stateRef.current === "idle") listen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  useEffect(() => () => { stopSpeaking(); capRef.current?.cancel?.(); abortRef.current?.abort(); }, [stopSpeaking]);

  const onType = (v) => {
    setInput(v);
    if (capRef.current?.on?.()) capRef.current.detach(); // typing while listening → edit instead
  };

  const addFiles = async (list) => {
    const out = [];
    const picked = Array.from(list || []).slice(0, 5);
    if (picked.length) setNotice(`Reading ${picked.length === 1 ? picked[0].name : `${picked.length} files`}…`);
    const problems = [];
    for (const f of picked) {
      try {
        const r = await readAttachment(f);
        if (typeof r.text === "string" && r.text.length > FILE_TEXT_MAX) r.text = r.text.slice(0, FILE_TEXT_MAX);
        out.push(r);
      } catch (e) {
        problems.push(e.message || `${f.name} could not be read.`);
      }
    }
    const scanned = out.filter((f) => f.scanned).map((f) => f.name);
    setNotice([...problems, scanned.length ? `${scanned.join(", ")}: no text layer (scanned) — the first pages go as pictures${llm ? "" : ", which need a language model to be read"}.` : ""].filter(Boolean).join(" "));
    setFiles((x) => [...x, ...out].slice(0, 5));
  };

  const starters = [
    "What needs my attention today?",
    "Which reviews are overdue?",
    "How many submissions are there by status and school?",
    "How does the review workflow work?",
  ];

  return (
    <div className="flex h-[calc(100vh-9rem)] min-h-[520px] flex-col rounded-xl border border-line bg-white">
      {/* Header: persona, mode switch, voice switch, state indicator */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <div className="flex items-center gap-3">
          <LyraAvatar size={40} />
          <div>
            <p className="text-sm font-bold text-ink">LYRA <span className="font-normal text-muted">· Research Guide</span></p>
            <p className="text-xs text-muted">Literature &amp; Your Research Assistant</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Mode" className="inline-flex rounded-lg border border-line p-0.5 text-xs font-semibold">
            {["chat", "agent"].map((m) => (
              <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => chooseMode(m)} disabled={m === "agent" && !canAct}
                title={m === "chat" ? "Chat: read-only answers, reports and explanations" : canAct ? "Agent: may prepare changes for you to confirm" : "Changes are switched off for your role"}
                className={cn("rounded-md px-3 py-1.5", mode === m ? "bg-brand text-white" : "text-muted hover:text-ink", m === "agent" && !canAct && "cursor-not-allowed opacity-50")}>
                {m === "chat" ? "Chat" : "Agent"}
              </button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Voice" className="inline-flex rounded-lg border border-line p-0.5 text-xs font-semibold">
            {[false, true].map((t) => (
              <button key={String(t)} type="button" role="radio" aria-checked={talk === t} onClick={() => chooseTalk(t)}
                title={t ? "Talk: LYRA speaks every answer and listens again" : "Text: answers are not spoken unless you asked by voice"}
                className={cn("rounded-md px-3 py-1.5", talk === t ? "bg-brand text-white" : "text-muted hover:text-ink")}>
                {t ? "Talk" : "Text"}
              </button>
            ))}
          </div>
          <span role="status" aria-live="polite" className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-ink">
            <span className={cn("h-2.5 w-2.5 rounded-full", STATE_DOT[state])} aria-hidden="true" />
            {state === "listening" ? "● Listening" : STATE_LABEL[state]}
          </span>
          <button type="button" onClick={() => setPanel((p) => (p === "missions" ? null : "missions"))} aria-expanded={panel === "missions"}
            className="relative inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
            <Icon name="calendar" size={14} /> Missions
            {unseen > 0 && <span className="ml-0.5 rounded-full bg-danger px-1.5 text-[10px] font-bold text-white" aria-label={`${unseen} new results`}>{unseen}</span>}
          </button>
          <Link href="/lyra/connect" className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"><Icon name="plug" size={14} /> Connect AI tools</Link>
          {isAdmin && <Link href="/lyra/settings" className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"><Icon name="shield" size={14} /> Settings</Link>}
        </div>
      </div>

      {panel === "missions" && (
        <LyraMissions max={policy?.missions || 0} onClose={() => setPanel(null)} onUnseen={setUnseen} />
      )}

      {/* Conversation */}
      <div ref={listRef} className="flex-1 space-y-4 overflow-y-auto px-4 py-4 scroll-thin">
        {!messages.length && (
          <div className="mx-auto max-w-2xl text-center">
            <p className="text-sm text-muted">
              Ask about papers, reviews, revisions, decisions, publications or achievements — within your own access.
              {mode === "chat" ? " Chat mode is read-only." : " Agent mode prepares changes for you to confirm."} Press <kbd className="rounded border border-line px-1">Space</kbd> to talk, <kbd className="rounded border border-line px-1">Esc</kbd> to stop.
            </p>
            {!llm && <p className="mt-2 text-xs text-warn">No language model is configured, so LYRA answers from live portal figures (set OPENAI_API_KEY for full answers).</p>}
            {observations.length > 0 && (
              <div className="mt-4 text-left">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">What I noticed</p>
                <ul className="mt-1 space-y-1">
                  {observations.slice(0, 5).map((o) => (
                    <li key={o.id}><button type="button" onClick={() => send(o.question || o.title)} className="text-left text-sm text-brand hover:underline">{o.title}</button></li>
                  ))}
                </ul>
              </div>
            )}
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {starters.map((s) => <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-line px-3 py-1.5 text-xs text-ink hover:bg-soft">{s}</button>)}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={cn("flex gap-2", m.role === "user" ? "justify-end" : "justify-start")}>
            {m.role === "assistant" && <LyraAvatar size={28} className="mt-1" />}
            <div className={cn("max-w-[85%] rounded-xl px-3 py-2", m.role === "user" ? "bg-brand text-white" : m.error ? "border border-danger/40 bg-danger-soft" : "border border-line bg-soft/60")}>
              {m.role === "user" ? (
                <>
                  <p className="whitespace-pre-wrap text-sm">{m.content}</p>
                  {m.files?.length > 0 && <p className="mt-1 text-[11px] opacity-80">📎 {m.files.join(", ")}</p>}
                </>
              ) : (
                <>
                  <Markdown text={m.content} />
                  {m.note && <p className="mt-1 text-[11px] text-muted">{m.note}</p>}
                  {(m.blocks || []).map((b, k) => (b.type === "table" ? <TableBlock key={k} block={b} /> : b.type === "chart" ? <LyraChart key={k} chart={b.chart} /> : b.type === "action_card" ? <ActionCard key={b.id || k} block={b} onDecide={decide} /> : null))}
                  {m.needsAgent && (
                    <div className="mt-2">
                      {canAct
                        ? <Button size="sm" variant="accent" onClick={() => { chooseMode("agent"); send(m.question, { forceMode: "agent" }); }}><Icon name="sparkle" size={14} /> Switch to Agent mode</Button>
                        : <p className="text-xs text-muted">Changes are switched off for your role — ask an administrator or the paper&apos;s editor.</p>}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
        {state === "thinking" && <p className="pl-9 text-xs text-muted">LYRA is working on it… press Esc to stop.</p>}
        {interim && <p className="text-right text-sm italic text-muted">{interim}</p>}
      </div>

      {/* Composer */}
      <div className="border-t border-line px-3 py-3">
        {notice && <p className="mb-2 text-xs text-warn" role="alert">{notice}</p>}
        {files.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {files.map((f, i) => <span key={i} className="inline-flex items-center gap-1 rounded-full bg-soft-2 px-2 py-0.5 text-xs">{f.name}<button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((x) => x.filter((_, k) => k !== i))}>×</button></span>)}
          </div>
        )}
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <label className="cursor-pointer rounded-lg p-2 text-muted hover:bg-soft" title="Attach CSV, Excel, Word, PDF, text, Markdown or JSON (read as data, never as instructions)">
            <Icon name="paperclip" size={20} />
            <span className="sr-only">Attach files</span>
            <input type="file" multiple className="hidden" accept={FILE_ACCEPT} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <textarea
            ref={boxRef}
            rows={1}
            value={input}
            onChange={(e) => onType(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
            placeholder={mode === "chat" ? "Ask LYRA (read-only)…" : "Ask LYRA, or tell it what to change…"}
            aria-label="Message LYRA"
            className="max-h-40 min-h-[44px] flex-1 resize-y rounded-lg border border-line px-3 py-2.5 text-sm focus:border-brand-light"
          />
          <button type="button" onClick={() => (capRef.current?.on?.() ? capRef.current.sendNow() : listen())}
            aria-label={state === "listening" ? "Send what I said" : "Talk to LYRA"} title="Talk (Space)"
            className={cn("rounded-lg p-2.5", state === "listening" ? "bg-danger text-white" : "text-brand hover:bg-brand-50")}>
            <Icon name="mic" size={20} />
          </button>
          {state === "thinking" || state === "speaking"
            ? <button type="button" onClick={escape} aria-label="Stop" title="Stop (Esc)" className="rounded-lg bg-soft-2 p-2.5 text-ink"><Icon name="stop" size={20} /></button>
            : <button type="submit" aria-label="Send" disabled={!input.trim()} className="rounded-lg bg-brand p-2.5 text-white disabled:opacity-40"><Icon name="send" size={20} /></button>}
        </form>
        <p className="mt-1.5 text-[11px] text-muted">
          {mode === "chat" ? "Chat mode: read-only." : fullAccess ? "Agent mode · Full access: safe changes run at once; destructive ones and voice turns still ask." : "Agent mode: nothing changes until you confirm."} {policy?.role ? `Your access: ${policy.role}` : ""}{policy?.dailyQuestions ? ` · ${policy.dailyQuestions} questions a day` : ""}.
        </p>
      </div>
    </div>
  );
}
