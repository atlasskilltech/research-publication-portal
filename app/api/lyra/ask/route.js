// LYRA in-app agent — ask a question (Chat or Agent mode).
//   POST { question, history?, mode: "chat"|"agent", voice?, timeZone?, files?: [{ name, text } | { name, base64 } | { name, images }] }
// Word / PDF are read in the browser (components/agents/fileReader.js) and arrive
// as text; a scanned PDF arrives as up to 3 page images (JPEG data URLs).
// Identity from the session cookie; CSRF by middleware.js. The mode is enforced
// server-side (lib/lyraChat/engine.mjs): chat never prepares a change.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { ask } from "@/lib/lyraChat/engine.mjs";
import { readXlsx } from "@/lib/xlsx.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 12 * 1024 * 1024;

const csvCell = (v) => {
  const s = v instanceof Date ? v.toISOString().slice(0, 10) : v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** { name, base64 } of an .xlsx → { name, text } (every sheet as CSV). */
function xlsxToText(f) {
  try {
    const sheets = readXlsx(Buffer.from(String(f.base64 || ""), "base64"));
    const list = Array.isArray(sheets) ? sheets : Object.entries(sheets || {}).map(([name, rows]) => ({ name, rows }));
    return list.map((s) => `# sheet ${s.name || ""}\n${(s.rows || []).map((r) => Array.from(r || [], csvCell).join(",")).join("\n")}`).join("\n\n");
  } catch {
    return "";
  }
}

export async function POST(request) {
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) return NextResponse.json({ error: "The question and attachments are too large (12 MB at most)." }, { status: 413, headers: NO_STORE });
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Send JSON." }, { status: 400, headers: NO_STORE });
  const raw = (Array.isArray(body.files) ? body.files : []).slice(0, 5);
  const files = raw.map((f) => (f && f.base64 ? { name: f.name, text: xlsxToText(f) } : { name: f?.name, text: typeof f?.text === "string" ? f.text : "" }));
  const images = raw.flatMap((f) => (Array.isArray(f?.images) ? f.images : []));
  try {
    const out = await ask({
      db,
      viewer,
      question: body.question,
      history: body.history,
      mode: body.mode === "agent" ? "agent" : "chat",
      voice: !!body.voice,
      timeZone: typeof body.timeZone === "string" ? body.timeZone : null,
      files,
      images,
    });
    return NextResponse.json(out, { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "ask");
  }
}
