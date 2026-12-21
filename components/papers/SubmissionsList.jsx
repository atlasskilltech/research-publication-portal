"use client";

import { useEffect, useMemo, useState } from "react";
import PageHeader from "@/components/layout/PageHeader";
import Card from "@/components/ui/Card";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import Input from "@/components/ui/Input";
import Select from "@/components/ui/Select";
import Spinner from "@/components/ui/Spinner";
import EmptyState from "@/components/ui/EmptyState";
import Badge from "@/components/ui/Badge";
import RefId from "@/components/ui/RefId";

const STATUS_CLS = {
  SUBMITTED: "bg-soft-2 text-muted border-line",
  UNDER_REVIEW: "bg-warn-soft text-warn border-warn/30",
  REVISION: "bg-warn-soft text-warn border-warn/30",
  ACCEPTED: "bg-ok-soft text-ok border-ok/30",
  REJECTED: "bg-danger-soft text-danger border-danger/30",
  PUBLISHED: "bg-ok-soft text-ok border-ok/30",
  ARCHIVED: "bg-soft-2 text-muted border-line",
};

// Filter groups follow the paper reference prefix (AIDC for external authors).
const GROUP_ORDER = ["AIDC", "ISDI", "ISME", "UGDX", "LAW", "GEN"];
const GROUP_LABEL = { AIDC: "AIDC", ISDI: "ISDI", ISME: "ISME", UGDX: "uGDX", LAW: "LAW", GEN: "No school" };

/**
 * Paper list used by /submissions (own papers, or all papers for an admin)
 * and /spoc (papers assigned to the user as SPOC).
 *   scope: "default" | "spoc"
 *   manage: show filters, selection and bulk download (admin / SPOC)
 */
export default function SubmissionsList({ scope = "default", manage = false, eyebrow, title, emptyMessage }) {
  const [papers, setPapers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState(() => new Set());
  const [downloading, setDownloading] = useState(false);
  const [dlError, setDlError] = useState("");
  const showAuthor = scope !== "spoc";

  async function load() {
    setLoading(true); setError("");
    try {
      const res = await fetch(scope === "spoc" ? "/api/papers?scope=spoc" : "/api/papers", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not load submissions.");
      setPapers(data.papers || []);
      setSelected(new Set());
    } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [scope]); // eslint-disable-line react-hooks/exhaustive-deps

  const groupOptions = useMemo(() => {
    const present = new Set(papers.map((p) => p.group).filter(Boolean));
    const known = GROUP_ORDER.filter((g) => present.has(g));
    const other = [...present].filter((g) => !GROUP_ORDER.includes(g)).sort();
    return [{ value: "", label: "All schools & AIDC" }, ...[...known, ...other].map((g) => ({ value: g, label: GROUP_LABEL[g] || g }))];
  }, [papers]);

  const statusOptions = useMemo(() => {
    const present = [...new Set(papers.map((p) => p.status).filter(Boolean))].sort();
    return [{ value: "", label: "All statuses" }, ...present.map((s) => ({ value: s, label: s.replace(/_/g, " ") }))];
  }, [papers]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return papers.filter((p) => {
      if (group && p.group !== group) return false;
      if (status && p.status !== status) return false;
      if (!s) return true;
      return p.title.toLowerCase().includes(s) || (p.refId || "").toLowerCase().includes(s)
        || (p.correspondingAuthor || "").toLowerCase().includes(s);
    });
  }, [papers, q, group, status]);

  const shownSelected = shown.filter((p) => selected.has(p.id));
  const allShownSelected = shown.length > 0 && shownSelected.length === shown.length;
  const filtered = !!(q || group || status);

  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }
  function toggleAllShown() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allShownSelected) shown.forEach((p) => next.delete(p.id));
      else shown.forEach((p) => next.add(p.id));
      return next;
    });
  }

  async function bulkDownload() {
    const ids = shownSelected.map((p) => p.id);
    if (!ids.length) return;
    setDownloading(true); setDlError("");
    try {
      const res = await fetch("/api/papers/bulk-download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Could not download the selected papers.");
      }
      const blob = await res.blob();
      const match = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = match ? match[1] : "manuscripts.zip";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setDlError(e.message); }
    finally { setDownloading(false); }
  }

  const cols = manage
    ? "md:grid-cols-[auto_2fr_1fr_0.8fr_0.8fr_auto]"
    : "md:grid-cols-[2fr_1fr_0.8fr_0.8fr_auto]";

  return (
    <>
      <PageHeader
        eyebrow={eyebrow}
        title={title}
        subtitle={loading ? "Loading…" : filtered
          ? `${shown.length} of ${papers.length} paper${papers.length === 1 ? "" : "s"}`
          : `${papers.length} paper${papers.length === 1 ? "" : "s"}`}
        action={scope === "spoc" ? null : <Button href="/submit"><Icon name="plus" size={16} /> Submit new paper</Button>}
      />

      <Card className="mb-5 p-4">
        <div className={manage ? "grid gap-3 md:grid-cols-[2fr_1fr_1fr]" : ""}>
          <div className="relative">
            <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
            <Input placeholder="Search title, reference ID or author…" className="pl-9" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search submissions" />
          </div>
          {manage && (
            <>
              <Select aria-label="Filter by school or AIDC" options={groupOptions} value={group} onChange={(e) => setGroup(e.target.value)} />
              <Select aria-label="Filter by status" options={statusOptions} value={status} onChange={(e) => setStatus(e.target.value)} />
            </>
          )}
        </div>
        {manage && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted">
              {shownSelected.length ? `${shownSelected.length} selected` : "Select papers to download their manuscripts as one ZIP file."}
              {filtered && (
                <button type="button" className="ml-3 font-semibold text-brand underline-offset-2 hover:underline"
                  onClick={() => { setQ(""); setGroup(""); setStatus(""); }}>Clear filters</button>
              )}
            </p>
            <Button size="sm" onClick={bulkDownload} disabled={!shownSelected.length || downloading}>
              {downloading ? <Spinner /> : <Icon name="download" size={16} />}
              {downloading ? "Preparing ZIP…" : `Download selected${shownSelected.length ? ` (${shownSelected.length})` : ""}`}
            </Button>
          </div>
        )}
        {dlError && <p className="mt-2 text-sm text-danger" role="alert">{dlError}</p>}
      </Card>

      <Card className="overflow-hidden">
        <div className={`hidden border-b border-line bg-soft px-5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted md:grid ${cols} md:items-center md:gap-3`}>
          {manage && (
            <input type="checkbox" className="h-4 w-4 accent-brand" checked={allShownSelected} onChange={toggleAllShown}
              disabled={!shown.length} aria-label="Select all shown papers" />
          )}
          <span>Title</span><span>{showAuthor ? "Corresponding author" : "School"}</span><span>Status</span><span>Submitted</span><span className="text-right">Open</span>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-5 py-10 text-sm text-muted"><Spinner /> Loading…</div>
        ) : error ? (
          <div className="px-5 py-10 text-center text-sm text-danger">{error}<div className="mt-3"><Button variant="outline" size="sm" onClick={load}>Retry</Button></div></div>
        ) : shown.length === 0 ? (
          <div className="px-5 py-10">
            <EmptyState icon="submissions" title={filtered ? "No matches" : "No papers yet"}
              message={filtered ? "Try a different search or filter." : emptyMessage}
              action={!filtered && scope !== "spoc" && <Button href="/submit" size="sm"><Icon name="plus" size={14} /> Submit new paper</Button>} />
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {manage && (
              <li className="flex items-center gap-2 px-4 py-2.5 text-sm text-muted md:hidden">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={allShownSelected} onChange={toggleAllShown} aria-label="Select all shown papers" />
                Select all shown
              </li>
            )}
            {shown.map((p) => (
              <li key={p.id} className={`flex flex-col gap-2 px-4 py-3.5 sm:px-5 md:grid ${cols} md:items-center md:gap-3`}>
                {manage && (
                  <input type="checkbox" className="h-4 w-4 accent-brand" checked={selected.has(p.id)} onChange={() => toggle(p.id)}
                    aria-label={`Select ${p.refId || p.title}`} />
                )}
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink">{p.title}</p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted"><RefId value={p.refId} />{p.authorCount} author{p.authorCount === 1 ? "" : "s"}</p>
                </div>
                <div className="truncate text-sm text-muted">
                  {showAuthor ? p.correspondingAuthor || "—" : GROUP_LABEL[p.group] || p.group || "—"}
                </div>
                <div><Badge className={STATUS_CLS[p.status] || STATUS_CLS.SUBMITTED}>{p.status}</Badge></div>
                <div className="text-xs text-muted">{new Date(p.createdAt).toLocaleDateString()}</div>
                <div className="md:text-right"><Button href={`/submissions/${p.id}`} variant="outline" size="sm">Open</Button></div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
