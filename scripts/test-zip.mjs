// Offline test for lib/zip.mjs (bulk manuscript download ZIP writer).
// Run: node scripts/test-zip.mjs
import { inflateRawSync } from "node:zlib";
import { buildZip, uniqueEntryName, crc32 } from "../lib/zip.mjs";

let failed = 0;
const check = (name, ok) => { console.log(`  ${ok ? "✓" : "✗"} ${name}`); if (!ok) failed++; };

check("crc32 matches the standard check value", crc32(Buffer.from("123456789")) === 0xcbf43926);

const used = new Set();
const a = uniqueEntryName("AIDC-2026-0001_my paper.pdf", used);
const b = uniqueEntryName("AIDC-2026-0001_my paper.pdf", used);
check("entry names are made safe", a === "AIDC-2026-0001_my_paper.pdf");
check("duplicate names get a suffix", b === "AIDC-2026-0001_my_paper-2.pdf");
check("path separators are removed", !uniqueEntryName("../../etc/passwd", new Set()).includes("/"));

const text = Buffer.from("hello world ".repeat(500));
const tiny = Buffer.from([1, 2, 3]);
const zip = buildZip([{ name: a, data: text }, { name: b, data: tiny }]);

// Walk the local headers and check each entry round-trips.
let off = 0;
const out = [];
while (zip.readUInt32LE(off) === 0x04034b50) {
  const method = zip.readUInt16LE(off + 8);
  const crc = zip.readUInt32LE(off + 14);
  const csize = zip.readUInt32LE(off + 18);
  const nlen = zip.readUInt16LE(off + 26);
  const name = zip.subarray(off + 30, off + 30 + nlen).toString("utf8");
  const body = zip.subarray(off + 30 + nlen, off + 30 + nlen + csize);
  const data = method === 8 ? inflateRawSync(body) : Buffer.from(body);
  out.push({ name, data, crc, method });
  off += 30 + nlen + csize;
}
check("two entries written", out.length === 2);
check("compressible entry is deflated and round-trips", out[0].method === 8 && out[0].data.equals(text) && out[0].crc === crc32(text));
check("tiny entry is stored and round-trips", out[1].method === 0 && out[1].data.equals(tiny));
check("end-of-central-directory record is last", zip.readUInt32LE(zip.length - 22) === 0x06054b50 && zip.readUInt16LE(zip.length - 12) === 2);

console.log(failed ? `\n✗ FAIL — ${failed} check(s) failed.` : "\n✓ PASS — ZIP writer is sound.");
process.exit(failed ? 1 : 0);
