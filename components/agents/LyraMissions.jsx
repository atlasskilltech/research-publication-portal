"use client";

import { useCallback, useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import { cn } from "@/lib/cn";

/**
 * LyraMissions — the signed-in person's own scheduled missions / watchers
 * (lib/lyraChat/missions.mjs) and their results (the in-app inbox).
 * Create, edit, pause / resume, run now, delete. Missions are read-only when
 * they run: they report, they never change anything.
 */
const EVERY_LABEL = { hourly: "Every hour", daily: "Every day", weekdays: "Weekdays (Mon–Fri)", weekly: "Once a week", monthly: "Once a month" };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const TEMPLATES = [
  { name: "Morning briefing", prompt: "What needs my attention today in the Research Publication portal? List anything overdue or waiting on me.", schedule: { every: "weekdays", hour: 9, minute: 0 }, onlyWhenAlert: false },
  { name: "Overdue reviews watcher", prompt: "Are any reviews overdue? List them with the paper reference and how many days overdue.", schedule: { every: "daily", hour: 10, minute: 0 }, onlyWhenAlert: true },
  { name: "Weekly submissions summary", prompt: "Summarise this week's submissions by status and school, compared with last week.", schedule: { every: "weekly", hour: 17, minute: 0, weekday: 5 }, onlyWhenAlert: false },
];
const blank = () => ({ id: null, name: "", prompt: "", schedule: { every: "daily", hour: 9, minute: 0 }, deliverEmail: true, deliverInApp: true, onlyWhenAlert: false });
const when = (d) => (d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST" : "—");
const STATUS_TONE = { done: "text-ok", quiet: "text-muted", failed: "text-danger", skipped: "text-warn", running: "text-warn" };

async function api(url, init) {
  const r = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "That did not work.");
  return d;
}

export default function LyraMissions({ max = 0, onClose, onUnseen }) {
  const [data, setData] = useState({ missions: [], runs: [], unseen: 0 });
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(null);

  const load = useCallback(async () => {
    try {
      const d = await api("/api/lyra/missions");
      setData(d);
      onUnseen?.(d.unseen || 0);
      if (d.unseen) await api("/api/lyra/missions", { method: "PATCH", body: JSON.stringify({ seen: "all" }) }).then(() => onUnseen?.(0)).catch(() => {});
    } catch (e) { setErr(e.message); }
  }, [onUnseen]);
  useEffect(() => { load(); }, [load]);

  const save = async (e) => {
    e.preventDefault();
    setBusy("save"); setErr("");
    try {
      const body = JSON.stringify({ name: form.name, prompt: form.prompt, schedule: form.schedule, deliverEmail: form.deliverEmail, deliverInApp: form.deliverInApp, onlyWhenAlert: form.onlyWhenAlert });
      if (form.id) await api(`/api/lyra/missions/${form.id}`, { method: "PATCH", body });
      else await api("/api/lyra/missions", { method: "POST", body });
      setForm(null);
      await load();
    } catch (x) { setErr(x.message); } finally { setBusy(""); }
  };
  const act = async (m, op) => {
    setBusy(`${op}:${m.id}`); setErr("");
    try {
      if (op === "delete") await api(`/api/lyra/missions/${m.id}`, { method: "DELETE" });
      else if (op === "run") { const r = await api(`/api/lyra/missions/${m.id}`, { method: "POST", body: JSON.stringify({ op: "run" }) }); setOpen(r.id); }
      else await api(`/api/lyra/missions/${m.id}`, { method: "PATCH", body: JSON.stringify({ enabled: op === "resume" }) });
      await load();
    } catch (x) { setErr(x.message); } finally { setBusy(""); }
  };
  const setSched = (k, v) => setForm((f) => ({ ...f, schedule: { ...f.schedule, [k]: v } }));
  const atLimit = data.missions.length >= max;

  return (
    <section className="max-h-[60%] overflow-y-auto border-b border-line bg-soft/40 px-4 py-3" aria-label="Missions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-bold text-ink">Missions &amp; watchers</p>
          <p className="text-xs text-muted">LYRA runs these on a schedule (IST), read-only, as you — and sends the result by email and / or here. A watcher only reports when something needs attention.</p>
        </div>
        <div className="flex gap-2">
          {max > 0 && !form && <Button size="sm" onClick={() => setForm(blank())} disabled={atLimit} title={atLimit ? `Your role allows ${max} missions` : undefined}><Icon name="plus" size={14} /> New mission</Button>}
          <Button size="sm" variant="outline" onClick={onClose}>Close</Button>
        </div>
      </div>
      {max <= 0 && <p className="mt-2 text-xs text-warn">Missions are switched off for your role. Ask a portal administrator.</p>}
      {err && <p className="mt-2 text-xs text-danger" role="alert">{err}</p>}

      {form && (
        <form onSubmit={save} className="mt-3 space-y-2 rounded-lg border border-line bg-white p-3">
          {!form.id && (
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATES.map((t) => <button key={t.name} type="button" onClick={() => setForm((f) => ({ ...f, ...t }))} className="rounded-full border border-line px-2.5 py-1 text-xs hover:bg-soft">{t.name}</button>)}
            </div>
          )}
          <label className="block text-xs font-semibold text-ink">Name
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={120} className="mt-1 w-full rounded-md border border-line px-2 py-1.5 text-sm font-normal" placeholder="Morning briefing" />
          </label>
          <label className="block text-xs font-semibold text-ink">What should LYRA check or report?
            <textarea value={form.prompt} onChange={(e) => setForm({ ...form, prompt: e.target.value })} maxLength={1500} rows={3} required className="mt-1 w-full rounded-md border border-line px-2 py-1.5 text-sm font-normal" placeholder="Which reviews are overdue? List them with the paper reference." />
          </label>
          <div className="flex flex-wrap items-end gap-2 text-xs">
            <label className="font-semibold text-ink">Repeat
              <select value={form.schedule.every} onChange={(e) => setSched("every", e.target.value)} className="mt-1 block rounded-md border border-line px-2 py-1.5 font-normal">
                {Object.entries(EVERY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
            {form.schedule.every === "weekly" && (
              <label className="font-semibold text-ink">Day
                <select value={form.schedule.weekday ?? 1} onChange={(e) => setSched("weekday", Number(e.target.value))} className="mt-1 block rounded-md border border-line px-2 py-1.5 font-normal">
                  {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                </select>
              </label>
            )}
            {form.schedule.every === "monthly" && (
              <label className="font-semibold text-ink">Day of month
                <input type="number" min={1} max={28} value={form.schedule.day ?? 1} onChange={(e) => setSched("day", Number(e.target.value))} className="mt-1 block w-20 rounded-md border border-line px-2 py-1.5 font-normal" />
              </label>
            )}
            {form.schedule.every !== "hourly" && (
              <label className="font-semibold text-ink">Hour (IST)
                <input type="number" min={0} max={23} value={form.schedule.hour ?? 9} onChange={(e) => setSched("hour", Number(e.target.value))} className="mt-1 block w-20 rounded-md border border-line px-2 py-1.5 font-normal" />
              </label>
            )}
            <label className="font-semibold text-ink">Minute
              <input type="number" min={0} max={59} value={form.schedule.minute ?? 0} onChange={(e) => setSched("minute", Number(e.target.value))} className="mt-1 block w-20 rounded-md border border-line px-2 py-1.5 font-normal" />
            </label>
          </div>
          <div className="flex flex-wrap gap-4 text-xs text-ink">
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={form.deliverEmail} onChange={(e) => setForm({ ...form, deliverEmail: e.target.checked })} /> Email me</label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={form.deliverInApp} onChange={(e) => setForm({ ...form, deliverInApp: e.target.checked })} /> Show here (in LYRA)</label>
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={form.onlyWhenAlert} onChange={(e) => setForm({ ...form, onlyWhenAlert: e.target.checked })} /> Watcher: only when something needs attention</label>
          </div>
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={busy === "save" || !form.prompt.trim() || (!form.deliverEmail && !form.deliverInApp)}>{busy === "save" ? "Saving…" : form.id ? "Save changes" : "Create mission"}</Button>
            <Button size="sm" variant="outline" type="button" onClick={() => setForm(null)}>Cancel</Button>
          </div>
        </form>
      )}

      {data.missions.length > 0 && (
        <ul className="mt-3 space-y-2">
          {data.missions.map((m) => (
            <li key={m.id} className={cn("rounded-lg border border-line bg-white p-3", !m.enabled && "opacity-70")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{m.name} {m.onlyWhenAlert && <span className="ml-1 rounded bg-soft-2 px-1.5 text-[10px] font-semibold uppercase text-muted">watcher</span>} {!m.enabled && <span className="ml-1 rounded bg-soft-2 px-1.5 text-[10px] font-semibold uppercase text-muted">paused</span>}</p>
                  <p className="text-xs text-muted">{m.scheduleText} · next {m.enabled ? when(m.nextRunAt) : "—"}{m.lastRunAt ? ` · last ${when(m.lastRunAt)} (${m.lastStatus})` : ""}</p>
                  <p className="mt-1 line-clamp-2 text-xs text-ink">{m.prompt}</p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => act(m, "run")} disabled={!!busy}>{busy === `run:${m.id}` ? "Running…" : "Run now"}</Button>
                  <Button size="sm" variant="outline" onClick={() => setForm({ ...m })} disabled={!!busy}>Edit</Button>
                  <Button size="sm" variant="outline" onClick={() => act(m, m.enabled ? "pause" : "resume")} disabled={!!busy}>{m.enabled ? "Pause" : "Resume"}</Button>
                  <Button size="sm" variant="outline" onClick={() => { if (window.confirm(`Delete "${m.name}" and its results?`)) act(m, "delete"); }} disabled={!!busy}>Delete</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Results</p>
        {!data.runs.length && <p className="mt-1 text-xs text-muted">No results yet.</p>}
        <ul className="mt-1 space-y-1">
          {data.runs.map((r) => (
            <li key={r.id} className="rounded-md border border-line bg-white">
              <button type="button" onClick={() => setOpen((o) => (o === r.id ? null : r.id))} aria-expanded={open === r.id} className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left">
                <span className="min-w-0 text-xs">
                  <span className="font-semibold text-ink">{r.missionName}</span>
                  {r.alert && r.status === "done" && <span className="ml-1.5 rounded bg-warn-soft px-1.5 text-[10px] font-semibold text-warn">needs attention</span>}
                  {!r.seen && <span className="ml-1.5 rounded bg-brand px-1.5 text-[10px] font-semibold text-white">new</span>}
                  <span className="block truncate text-muted">{r.error || r.summary || "—"}</span>
                </span>
                <span className={cn("shrink-0 text-[11px] font-semibold", STATUS_TONE[r.status] || "text-muted")}>{r.status} · {when(r.startedAt)}</span>
              </button>
              {open === r.id && r.answer && <div className="whitespace-pre-wrap border-t border-line px-3 py-2 text-xs text-ink">{r.answer}</div>}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
