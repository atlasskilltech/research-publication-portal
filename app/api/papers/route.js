// Paper submissions:
//   POST — create a submission (metadata in MySQL + manuscript on the private
//          server filesystem). Multipart form: title, abstract, keywords,
//          school (+ schoolName when an AIDC author picks "Other"),
//          authors (JSON), and the `manuscript` file. All mandatory.
//   GET  — list submissions: a submitter sees their own; an admin sees all;
//          ?scope=spoc → only the papers the caller is assigned to as SPOC.
//
// Security: identity from the session (never the client); the manuscript file
// is validated (size/signature/extension) before storage; the paper, authors,
// manuscript and activity rows are written in ONE transaction, and the stored
// file is deleted if that transaction fails. Author identity is kept in a
// separate table for double-blind review.
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { db, T } from "@/lib/db";
import { logActivity } from "@/lib/repos/rows.mjs";
import { uuid } from "@/lib/auth/crypto.mjs";
import { notifyLater } from "@/lib/notifyServer";
import { validatePaperMeta } from "@/lib/validation";
import { ValidationError } from "@/lib/errors";
import { validateUpload, newStorageKey, sha256, MAX_BYTES, ALLOWED, requestTooLarge } from "@/lib/manuscriptFiles";
import { saveManuscript, deleteManuscript, storageErrorReason } from "@/lib/storage";
import { refPrefix, refYear, nextPaperRef } from "@/lib/paperRef.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Filter group for a paper: its reference prefix (AIDC, ISDI, …), else its school. */
function paperGroup(p) {
  const prefix = String(p.ref_id || "").split("-")[0].toUpperCase();
  if (prefix) return prefix;
  return p.school_code ? String(p.school_code).toUpperCase() : "GEN";
}

export async function GET(request) {
  const me = await getSessionUser();
  if (!me) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  // ?scope=spoc — the papers this user is assigned to as SPOC (only those).
  const scope = new URL(request.url).searchParams.get("scope");
  const spocScope = scope === "spoc";
  if (spocScope && !(me.roles || []).includes("SPOC")) {
    return NextResponse.json({ error: "You do not have the SPOC role." }, { status: 403 });
  }

  try {
    const cols = "p.id, p.ref_id, p.title, p.status, p.school_code, p.submitted_by, p.created_at";
    let papers;
    if (spocScope) {
      papers = await db.query(
        `SELECT DISTINCT ${cols} FROM \`${T.papers}\` p
           JOIN \`${T.paperAssignments}\` a ON a.paper_id = p.id AND a.assignee = ? AND a.role = 'SPOC'
          WHERE p.submitted_by <> ?
          ORDER BY p.created_at DESC`,
        [me.id, me.id],
      );
    } else if (me.isAdmin) {
      papers = await db.query(`SELECT ${cols} FROM \`${T.papers}\` p ORDER BY p.created_at DESC`);
    } else {
      papers = await db.query(
        `SELECT ${cols} FROM \`${T.papers}\` p WHERE p.submitted_by = ? ORDER BY p.created_at DESC`,
        [me.id],
      ); // submitters: own only
    }

    // Corresponding author is visible to the owner and to admins (not to
    // assigned users such as a SPOC or reviewer: double-blind).
    const showAuthors = !spocScope;
    const ids = papers.map((p) => p.id);
    const corr = new Map();
    const counts = new Map();
    if (ids.length) {
      const authors = await db.query(
        `SELECT paper_id, full_name, is_corresponding FROM \`${T.paperAuthors}\` WHERE paper_id IN (?)`, [ids]);
      authors.forEach((a) => {
        counts.set(a.paper_id, (counts.get(a.paper_id) || 0) + 1);
        if (a.is_corresponding) corr.set(a.paper_id, a.full_name);
      });
    }

    const rows = papers.map((p) => ({
      id: p.id,
      refId: p.ref_id || null,
      title: p.title,
      status: p.status,
      school: p.school_code || null,
      group: paperGroup(p),
      createdAt: p.created_at,
      correspondingAuthor: showAuthors ? corr.get(p.id) || null : null,
      authorCount: counts.get(p.id) || 0,
      mine: p.submitted_by === me.id,
    }));
    return NextResponse.json({ papers: rows });
  } catch (e) {
    console.error("papers GET:", e?.code || e?.message);
    return NextResponse.json({ error: "Could not load submissions." }, { status: 500 });
  }
}

export async function POST(request) {
  const me = await getSessionUser();
  if (!me) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  // ---- Parse multipart form -------------------------------------------------
  if (requestTooLarge(request.headers)) {
    return NextResponse.json({ error: "File exceeds the 25 MB limit." }, { status: 413 });
  }
  let form;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid form submission." }, { status: 400 });
  }

  let meta;
  try {
    let authors = [];
    const authorsRaw = form.get("authors");
    if (typeof authorsRaw === "string" && authorsRaw) {
      try { authors = JSON.parse(authorsRaw); } catch { throw new ValidationError("Authors list is malformed."); }
    }
    meta = validatePaperMeta({
      title: form.get("title"),
      abstract: form.get("abstract"),
      keywords: form.get("keywords"),
      school: form.get("school"),
      schoolName: form.get("schoolName"),
      authors,
      // "Other" is for external AIDC authors (and an admin previewing that view).
    }, { allowOther: me.baseType === "AUTHOR" || me.isAdmin });
  } catch (e) {
    if (e instanceof ValidationError) {
      return NextResponse.json({ error: e.message, issues: e.fields }, { status: 422 });
    }
    throw e;
  }
  // Exactly one corresponding author (validatePaperMeta enforces it; re-checked
  // here because MySQL has no partial unique index to back it up).
  if (meta.authors.filter((a) => a.isCorresponding).length !== 1) {
    return NextResponse.json({ error: "Please check the submission.", issues: { corresponding: "Select exactly one corresponding author." } }, { status: 422 });
  }

  // ---- Validate the manuscript file (server-side, never trust the client) --
  const file = form.get("manuscript");
  if (!file || typeof file.arrayBuffer !== "function") {
    return NextResponse.json({ error: "Attach a manuscript file (PDF, DOCX or DOC)." }, { status: 422 });
  }
  if (typeof file.size === "number" && file.size > MAX_BYTES) {
    return NextResponse.json({ error: "File exceeds the 25 MB limit." }, { status: 422 });
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const verdict = validateUpload({ originalName: file.name, declaredMime: file.type, size: buffer.length, buffer });
  if (!verdict.ok) {
    return NextResponse.json({ error: verdict.error }, { status: 422 });
  }
  // Trusted type from the verified signature, never the browser's.
  const mimeType = ALLOWED[verdict.ext].mime;

  // ---- Store the file, then write metadata in one transaction --------------
  const key = newStorageKey(verdict.ext);
  try {
    await saveManuscript(key, buffer, mimeType);
  } catch (e) {
    const reason = storageErrorReason(e);
    console.error("papers POST: storage:", reason, e?.message);
    return NextResponse.json({ error: `Could not store the manuscript — ${reason}.`, reason }, { status: 500 });
  }

  const paperId = uuid();
  let refId;
  try {
    await db.transaction(async (tx) => {
      // Readable reference ID (ISDI-2026-0001 …), minted by the server in THIS
      // transaction so it is unique and never skipped (lib/paperRef.mjs).
      refId = await nextPaperRef(tx, {
        prefix: refPrefix({ baseType: me.baseType, schoolCode: meta.school }),
        year: refYear(new Date()),
      });
      await tx.exec(
        `INSERT INTO \`${T.papers}\` (id, ref_id, title, abstract, keywords, school_code, school_name, status, submitted_by, current_round, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', ?, 0, UTC_TIMESTAMP(3), UTC_TIMESTAMP(3))`,
        [paperId, refId, meta.title, meta.abstract, JSON.stringify(meta.keywords), meta.school, meta.schoolName, me.id],
      );
      await tx.exec(
        `INSERT INTO \`${T.paperAuthors}\` (id, paper_id, full_name, email, affiliation, is_corresponding, author_order, created_at) VALUES ?`,
        [meta.authors.map((a) => [uuid(), paperId, a.fullName, a.email, a.affiliation, a.isCorresponding ? 1 : 0, a.order, new Date()])],
      );
      await tx.exec(
        `INSERT INTO \`${T.paperManuscripts}\` (id, paper_id, version, storage_key, original_filename, mime_type, byte_size, sha256, uploaded_by, created_at)
         VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(3))`,
        [uuid(), paperId, key, String(file.name || "").slice(0, 255), mimeType, buffer.length, sha256(buffer), me.id],
      );
      await logActivity(tx, paperId, me.id, "SUBMITTED", { authors: meta.authors.length });
    });
  } catch (e) {
    // The transaction rolled back (no half-written submission); remove the
    // stored file so no orphan remains.
    console.error("papers POST: db:", e?.code || e?.message);
    await deleteManuscript(key);
    return NextResponse.json({ error: "Could not save the submission. Please try again." }, { status: 500 });
  }

  notifyLater("SUBMISSION_RECEIVED", { paperId, actorId: me.id });
  return NextResponse.json({ ok: true, id: paperId, refId }, { status: 201 });
}
