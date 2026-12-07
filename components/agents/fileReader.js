/**
 * LYRA attachments read IN THE BROWSER (ATLAS Agent Standard v1 §9): Word
 * (.docx) and PDF are turned into TEXT here, with readers loaded lazily from a
 * CDN only when such a file is attached (ported from the reference
 * implementation, AILA's aila-files.js). Only the text is sent to the server —
 * never the file. A scanned PDF (no text layer) has its first SCAN_PAGES pages
 * rendered to JPEG images, which the server passes to the language model (it
 * says so when no model is configured).
 *
 * CSV / text / Markdown / JSON are read as text; Excel (.xlsx) keeps going to
 * the server's own parser (lib/xlsx.mjs).
 */
const LIBS = {
  mammoth: { url: "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js", ok: () => window.mammoth },
  pdf: { url: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js", ok: () => window.pdfjsLib },
};
const PDF_WORKER = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
export const MAX_PDF_PAGES = 80;
export const SCAN_PAGES = 3;
export const MAX_BYTES = 15 * 1024 * 1024;
export const ACCEPT = ".csv,.tsv,.txt,.md,.json,.log,.xlsx,.docx,.pdf";

const OLD = { doc: "Word 97-2003 (.doc) — save it as .docx", rtf: ".rtf — save it as .docx or .txt", odt: ".odt — save it as .docx", pages: ".pages — export it as .docx or PDF", xls: "old Excel (.xls) — save it as .xlsx" };

export const extOf = (name) => ((/\.([a-z0-9]+)$/i.exec(String(name || "")) || [])[1] || "").toLowerCase();

/** "text" | "xlsx" | "docx" | "pdf" | "" for a File. Pure. */
export function kindOf(file) {
  const e = extOf(file?.name);
  if (["csv", "tsv", "txt", "md", "json", "log"].includes(e) || /^text\//.test(file?.type || "")) return "text";
  if (e === "xlsx") return "xlsx";
  if (e === "docx") return "docx";
  if (e === "pdf" || /pdf$/i.test(file?.type || "")) return "pdf";
  return "";
}

export function refusal(file) {
  const e = extOf(file?.name);
  if (OLD[e]) return `I can't read ${OLD[e]} and attach it again.`;
  return `I can read CSV, Excel (.xlsx), Word (.docx), PDF, text, Markdown and JSON — not "${file?.name || "that file"}".`;
}

const loading = {};
function load(key) {
  const lib = LIBS[key];
  if (lib.ok()) return Promise.resolve(lib.ok());
  if (loading[key]) return loading[key];
  loading[key] = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = lib.url;
    s.async = true;
    s.onload = () => (lib.ok() ? resolve(lib.ok()) : reject(new Error("The file reader did not load. Check your connection and try again.")));
    s.onerror = () => { loading[key] = null; reject(new Error("The file reader could not be loaded (network). Try again.")); };
    document.head.appendChild(s);
  });
  return loading[key];
}

async function readDocx(file) {
  const mammoth = await load("mammoth");
  const out = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
  return { text: String(out?.value || "") };
}

async function readPdf(file) {
  const lib = await load("pdf");
  try { lib.GlobalWorkerOptions.workerSrc = PDF_WORKER; } catch { /* older build */ }
  const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  const n = Math.min(doc.numPages || 0, MAX_PDF_PAGES);
  const out = [];
  for (let i = 1; i <= n; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    const lines = [];
    let line = "";
    let lastY = null;
    for (const it of tc.items || []) {
      const y = it.transform ? Math.round(it.transform[5]) : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) { lines.push(line); line = ""; }
      line += (line && !/\s$/.test(line) && it.str && !/^\s/.test(it.str) ? " " : "") + (it.str || "");
      lastY = y;
    }
    if (line) lines.push(line);
    const t = lines.join("\n").trim();
    if (t) out.push(`--- Page ${i} ---\n${t}`);
  }
  let text = out.join("\n\n");
  if (doc.numPages > n) text += `\n\n[Only the first ${n} of ${doc.numPages} pages were read.]`;
  if (text.replace(/--- Page \d+ ---/g, "").trim().length >= 40) return { text };
  // Scanned PDF: no text layer → the first pages as pictures.
  const images = [];
  for (let i = 1; i <= Math.min(doc.numPages || 0, SCAN_PAGES); i++) {
    const pg = await doc.getPage(i);
    const vp0 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: Math.min(2, 1600 / Math.max(vp0.width, vp0.height)) });
    const c = document.createElement("canvas");
    c.width = Math.round(vp.width);
    c.height = Math.round(vp.height);
    const g = c.getContext("2d");
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: g, viewport: vp }).promise;
    images.push(c.toDataURL("image/jpeg", 0.82));
  }
  return { text: "", images, scanned: true };
}

/**
 * One File → what to send: { name, text } | { name, base64 } (xlsx) |
 * { name, text:"", images:[dataURL…], scanned:true }. Throws a readable Error.
 */
export async function readAttachment(file) {
  const kind = kindOf(file);
  if (!kind) throw new Error(refusal(file));
  if (file.size > MAX_BYTES) throw new Error(`"${file.name}" is larger than 15 MB — send a smaller file.`);
  if (kind === "text") return { name: file.name, text: await file.text() };
  if (kind === "xlsx") {
    if (file.size > 4 * 1024 * 1024) throw new Error(`"${file.name}" is larger than 4 MB — save it as CSV or send a smaller file.`);
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { name: file.name, base64: btoa(bin) };
  }
  const r = kind === "docx" ? await readDocx(file) : await readPdf(file);
  if (!r.text.trim() && !(r.images || []).length) throw new Error(`"${file.name}" has no readable text.`);
  return { name: file.name, ...r };
}
