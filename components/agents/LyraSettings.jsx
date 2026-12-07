"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";

/**
 * LyraSettings — administrators set LYRA's per-role access policy and the
 * Full access switch. Stored in research_agent_settings; LYRA_ACCESS_POLICY
 * (env) stays the fallback default. Only administrators can ever read every
 * table (the server enforces it whatever is sent).
 */
const ROLE_LABEL = { administrator: "Administrator", programChair: "Program Chair", editor: "Editor", reviewer: "Reviewer", faculty: "Faculty", student: "Student", author: "External author (AIDC)" };

export default function LyraSettings() {
  const [data, setData] = useState(null);
  const [policy, setPolicy] = useState({});
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = async () => {
    const r = await fetch("/api/lyra/settings");
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setErr(d.error || "Could not load the settings."); return; }
    setData(d);
    setPolicy(d.policy);
  };
  useEffect(() => { load(); }, []);

  const put = async (body, what) => {
    setBusy(what); setErr(""); setMsg("");
    try {
      const r = await fetch("/api/lyra/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Could not save.");
      setData(d); setPolicy(d.policy); setMsg("Saved. It applies within 30 seconds on every server process.");
    } catch (e) { setErr(e.message); } finally { setBusy(""); }
  };
  const set = (role, k, v) => setPolicy((p) => ({ ...p, [role]: { ...p[role], [k]: v } }));

  if (!data) return <div className="rounded-xl border border-line bg-white p-6 text-sm text-muted">{err || "Loading…"}</div>;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-ink">LYRA settings</h1>
          <p className="text-sm text-muted">Who may use LYRA, how much, and what it may do. Every answer stays within the person&apos;s own portal access.</p>
        </div>
        <Link href="/lyra" className="text-sm font-semibold text-brand hover:underline">← Back to LYRA</Link>
      </div>
      {msg && <p className="rounded-lg bg-ok-soft px-3 py-2 text-sm text-ok" role="status">{msg}</p>}
      {err && <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">{err}</p>}

      <section className="rounded-xl border border-line bg-white p-5">
        <h2 className="text-base font-bold text-ink">Full access</h2>
        <p className="mt-1 text-sm text-muted">
          Off (default): every change LYRA prepares waits for the person to confirm. On: a <b>safe</b> change (adding an internal note) prepared in Agent mode runs straight away — it is still recorded on the action ledger. <b>Destructive</b> changes (status changes), voice turns, AI tools connected over MCP / IntelligenceOS and scheduled missions <b>always</b> ask.
        </p>
        <label className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" checked={!!data.fullAccess} disabled={busy === "fa"} onChange={(e) => put({ fullAccess: e.target.checked }, "fa")} />
          Full access is {data.fullAccess ? "ON" : "OFF"}
        </label>
      </section>

      <section className="rounded-xl border border-line bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-ink">Access policy by role</h2>
            <p className="mt-1 text-sm text-muted">{data.saved ? "Saved in the portal (overrides the LYRA_ACCESS_POLICY server default)." : "Using the server default (code defaults / LYRA_ACCESS_POLICY). Save to override it here."} Daily questions: 0 = no limit (IST day).</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => put({ policy }, "policy")} disabled={!!busy}><Icon name="check" size={14} /> {busy === "policy" ? "Saving…" : "Save policy"}</Button>
            {data.saved && <Button size="sm" variant="outline" onClick={() => put({ resetPolicy: true }, "reset")} disabled={!!busy}>Reset to server default</Button>}
          </div>
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="border-b border-line px-2 py-2">Role</th>
                <th className="border-b border-line px-2 py-2">Enabled</th>
                <th className="border-b border-line px-2 py-2">Daily questions</th>
                <th className="border-b border-line px-2 py-2">Actions (Agent mode)</th>
                <th className="border-b border-line px-2 py-2">Data read</th>
                <th className="border-b border-line px-2 py-2">Missions</th>
              </tr>
            </thead>
            <tbody>
              {data.roles.map((role) => {
                const p = policy[role] || {};
                return (
                  <tr key={role}>
                    <td className="border-b border-line px-2 py-2 font-semibold text-ink">{ROLE_LABEL[role] || role}</td>
                    <td className="border-b border-line px-2 py-2"><input type="checkbox" aria-label={`${role} enabled`} checked={!!p.enabled} onChange={(e) => set(role, "enabled", e.target.checked)} /></td>
                    <td className="border-b border-line px-2 py-2"><input type="number" min={0} max={100000} aria-label={`${role} daily questions`} value={p.dailyQuestions ?? 0} onChange={(e) => set(role, "dailyQuestions", Number(e.target.value))} className="w-24 rounded-md border border-line px-2 py-1" /></td>
                    <td className="border-b border-line px-2 py-2"><input type="checkbox" aria-label={`${role} actions`} checked={!!p.actions} onChange={(e) => set(role, "actions", e.target.checked)} /></td>
                    <td className="border-b border-line px-2 py-2">
                      <select aria-label={`${role} data read`} value={p.dataRead || "own"} onChange={(e) => set(role, "dataRead", e.target.value)} className="rounded-md border border-line px-2 py-1">
                        {role === "administrator" && <option value="all">Every table</option>}
                        <option value="own">Own rows only</option>
                        <option value="none">None</option>
                      </select>
                    </td>
                    <td className="border-b border-line px-2 py-2"><input type="number" min={0} max={50} aria-label={`${role} missions`} value={p.missions ?? 0} onChange={(e) => set(role, "missions", Number(e.target.value))} className="w-20 rounded-md border border-line px-2 py-1" /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-muted">Actions are always checked against the portal&apos;s own permissions too (administrator or the paper&apos;s editor). Only administrators can ever read every table.</p>
      </section>
    </div>
  );
}
