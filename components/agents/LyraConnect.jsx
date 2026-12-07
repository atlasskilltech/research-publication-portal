"use client";

import { useEffect, useState } from "react";
import PageHeader from "@/components/layout/PageHeader";
import LyraAvatar from "@/components/agents/LyraAvatar";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Spinner from "@/components/ui/Spinner";

const fmt = (v) => (v ? new Date(v).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "Never");

function Snippet({ title, text }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-muted">{title}</p>
        <button type="button" className="text-xs font-semibold text-brand hover:underline" onClick={async () => { try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ } }}>{copied ? "Copied" : "Copy"}</button>
      </div>
      <pre className="mt-1 overflow-x-auto rounded-lg bg-ink p-3 text-xs text-white">{text}</pre>
    </div>
  );
}

/**
 * Connect AI tools — personal access tokens for LYRA's MCP server (/mcp).
 * The token is shown ONCE; only its hash is stored. Every call made with it
 * acts as you, with exactly your portal access.
 */
export default function LyraConnect({ mcpUrl }) {
  const [tokens, setTokens] = useState(null);
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const r = await fetch("/api/lyra/tokens");
    const d = await r.json().catch(() => ({}));
    if (r.ok) setTokens(d.tokens || []); else { setTokens([]); setError(d.error || "Could not load your tokens."); }
  };
  useEffect(() => { load(); }, []);

  const create = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    const r = await fetch("/api/lyra/tokens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setError(d.error || "Could not create the token."); return; }
    setFresh(d.token); setName(""); load();
  };
  const revoke = async (id) => {
    const r = await fetch(`/api/lyra/tokens/${id}`, { method: "DELETE" });
    if (!r.ok) { const d = await r.json().catch(() => ({})); setError(d.error || "Could not revoke."); }
    load();
  };

  const tok = fresh || "<your token>";
  const claudeCode = `claude mcp add --transport http atlas-research ${mcpUrl} --header "Authorization: Bearer ${tok}"`;
  const json = JSON.stringify({ mcpServers: { "atlas-research": { type: "http", url: mcpUrl, headers: { Authorization: `Bearer ${tok}` } } } }, null, 2);
  const desktop = JSON.stringify({ mcpServers: { "atlas-research": { command: "npx", args: ["-y", "mcp-remote", mcpUrl, "--header", `Authorization: Bearer ${tok}`] } } }, null, 2);

  return (
    <div>
      <PageHeader icon={<LyraAvatar size={48} />} eyebrow="LYRA" title="Connect AI tools" subtitle="Use LYRA's tools from Claude Code, Claude Desktop or any MCP client. Every call acts as you, with exactly your portal access; changes are only prepared and run when you confirm them." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <p className="text-sm font-bold text-ink">Create a token</p>
          <form onSubmit={create} className="mt-3 flex gap-2">
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Claude Code on my laptop" aria-label="Token name" maxLength={100} />
            <Button type="submit" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create"}</Button>
          </form>
          {fresh && (
            <div className="mt-3 rounded-lg border border-warn/40 bg-warn-soft p-3">
              <p className="text-xs font-semibold text-ink">Copy your token now — it is shown only once.</p>
              <code className="mt-1 block break-all text-xs">{fresh}</code>
            </div>
          )}
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          <p className="mt-4 text-sm font-bold text-ink">Your tokens</p>
          {tokens === null ? <Spinner /> : tokens.length === 0 ? <p className="mt-1 text-sm text-muted">No tokens yet.</p> : (
            <ul className="mt-2 divide-y divide-line">
              {tokens.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <p className="font-semibold text-ink">{t.name} <span className="font-normal text-muted">…{t.last4}</span></p>
                    <p className="text-xs text-muted">Created {fmt(t.createdAt)} · last used {fmt(t.lastUsedAt)}{t.revokedAt ? ` · revoked ${fmt(t.revokedAt)}` : ""}</p>
                  </div>
                  {!t.revokedAt && <Button size="sm" variant="danger" onClick={() => revoke(t.id)}>Revoke</Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="p-4">
          <p className="text-sm font-bold text-ink">Set up your client</p>
          <p className="mt-1 text-xs text-muted">Server URL: <code>{mcpUrl}</code> (streamable HTTP, JSON-RPC).</p>
          <Snippet title="Claude Code" text={claudeCode} />
          <Snippet title="Claude Desktop (claude_desktop_config.json)" text={desktop} />
          <Snippet title="Any MCP client (JSON)" text={json} />
          <p className="mt-3 text-xs text-muted">Tools: research_* (papers, reviews, revisions, decisions, approvals, publications, volumes, achievements), lyra_database (read-only tables), lyra_search_docs, lyra_brain, lyra_ask (prepares changes only), lyra_confirm, lyra_cancel, lyra_proposals.</p>
        </Card>
      </div>
    </div>
  );
}
