// Bulk manuscript download → one ZIP file.
//   POST { ids: [paperId, …] }
//
// Who may use it:
//   administrator → any paper; the latest version, original file name
//   SPOC          → ONLY papers they are assigned to as SPOC (never their own);
//                   the same versions an assigned user may open one by one,
//                   with an identity-free name (<ref id>.<ext>, double-blind)
// Anyone else is refused. A paper the caller may not access, or one with no
// file on the server, is left out and listed in _not-included.txt (without
// saying why, so the response never reveals whether a paper exists).
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { db, T } from "@/lib/db";
import { logActivity } from "@/lib/repos/rows.mjs";
import { readManuscript } from "@/lib/storage";
import { loadPaperContext } from "@/lib/paperAccess";
import { permittedVersions, defaultVersion } from "@/lib/revisionLogic";
import { buildZip, uniqueEntryName } from "@/lib/zip.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PAPERS = 100;
const MAX_TOTAL_BYTES = 300 * 1024 * 1024; // 300 MB of manuscripts per ZIP

export async function POST(request) {
  const me = await getSessionUser();
  if (!me) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const isSpoc = (me.roles || []).includes("SPOC");
  if (!me.isAdmin && !isSpoc) return NextResponse.json({ error: "Not allowed." }, { status: 403 });

  let ids;
  try {
    const body = await request.json();
    ids = Array.isArray(body?.ids) ? [...new Set(body.ids.map((x) => String(x || "").trim()).filter(Boolean))] : [];
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  if (!ids.length) return NextResponse.json({ error: "Select at least one paper." }, { status: 422 });
  if (ids.length > MAX_PAPERS) {
    return NextResponse.json({ error: `You can download at most ${MAX_PAPERS} papers at a time.` }, { status: 422 });
  }

  try {
    const entries = [];
    const skipped = [];
    const used = new Set();
    let total = 0;

    for (const id of ids) {
      const ctx = await loadPaperContext(db, id, me);
      const spocHere = !!ctx && !ctx.isOwner
        && ctx.assignments.some((a) => a.assignee === me.id && a.role === "SPOC");
      if (!ctx || (!me.isAdmin && !spocHere)) { skipped.push(ctx?.paper?.ref_id || id); continue; }

      const ref = ctx.paper.ref_id || `paper-${String(id).slice(0, 8)}`;
      const all = await db.query(
        `SELECT version, storage_key, original_filename FROM \`${T.paperManuscripts}\` WHERE paper_id = ?`, [id]);
      const m = defaultVersion(permittedVersions(me.isAdmin ? "admin" : "assigned", all, ctx.released));
      if (!m) { skipped.push(ref); continue; }

      const bytes = await readManuscript(m.storage_key);
      if (!bytes) { skipped.push(ref); continue; }
      total += bytes.length;
      if (total > MAX_TOTAL_BYTES) {
        return NextResponse.json(
          { error: "The selected files are too large for one download (300 MB). Select fewer papers." },
          { status: 413 },
        );
      }

      const ext = m.storage_key.split(".").pop();
      const version = m.version ? `-v${m.version}` : "";
      const name = me.isAdmin && m.original_filename
        ? `${ref}${version}_${m.original_filename}`
        : `${ref}${version}.${ext}`;
      entries.push({ name: uniqueEntryName(name, used), data: bytes, paperId: id, version: m.version });
    }

    if (!entries.length) {
      return NextResponse.json({ error: "None of the selected papers has a manuscript you can download." }, { status: 404 });
    }
    if (skipped.length) {
      entries.push({
        name: uniqueEntryName("_not-included.txt", used),
        data: Buffer.from(`These papers were not included (no manuscript available to you):\n${skipped.join("\n")}\n`, "utf8"),
      });
    }

    // Same audit as a single download by an assigned user (admin downloads are not logged).
    if (!me.isAdmin) {
      for (const e of entries.filter((x) => x.paperId)) {
        try {
          await logActivity(db, e.paperId, me.id, "MANUSCRIPT_DOWNLOADED", { version: e.version, bulk: true });
        } catch (err) {
          console.error("bulk download audit:", err?.code || err?.message);
        }
      }
    }

    const zip = buildZip(entries);
    const stamp = new Date().toISOString().slice(0, 10);
    return new NextResponse(zip, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(zip.length),
        "Content-Disposition": `attachment; filename="manuscripts-${stamp}.zip"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    console.error("bulk download:", e?.code || e?.message);
    return NextResponse.json({ error: "Could not prepare the download." }, { status: 500 });
  }
}
