/** Paper submission rules (lib/paperMeta.js): all fields mandatory, "Other" school for AIDC only. */
import { checkPaperMeta, schoolOptions } from "../lib/paperMeta.js";

let failed = 0;
const check = (name, ok) => { console.log(`  ${ok ? "✓" : "✗"} ${name}`); if (!ok) failed++; };
const author = { fullName: "A. Author", email: "a@example.org", affiliation: "Example", isCorresponding: true };
const ok = { title: "A paper", abstract: "Text", keywords: "one, two", school: "ISDI", authors: [author] };
const errs = (over, opts) => Object.keys(checkPaperMeta({ ...ok, ...over }, opts).fields).join();
const aidc = { allowOther: true };

check("complete submission is valid", errs({}) === "");
for (const k of ["title", "abstract", "keywords", "school"]) check(`${k} is mandatory`, errs({ [k]: "  " }) === k);
for (const k of ["fullName", "email", "affiliation"]) {
  check(`every author needs ${k}`, errs({ authors: [author, { ...author, isCorresponding: false, [k]: "" }] }) === `authors.1.${k}`);
}
check("invalid author email", errs({ authors: [{ ...author, email: "nope" }] }) === "authors.0.email");
check("no authors", errs({ authors: [] }) === "authors");
check("exactly one corresponding author", errs({ authors: [author, author] }) === "corresponding" && errs({ authors: [{ ...author, isCorresponding: false }] }) === "corresponding");
check("unknown school", errs({ school: "XYZ" }) === "school" && errs({ school: "toString" }) === "school");
check("Other refused for ATLAS users", errs({ school: "OTHER", schoolName: "NID" }) === "school");
check("Other needs a name", errs({ school: "OTHER", schoolName: " " }, aidc) === "schoolName");
check("Other name over 200 characters", errs({ school: "OTHER", schoolName: "x".repeat(201) }, aidc) === "schoolName");
const v = checkPaperMeta({ ...ok, school: "OTHER", schoolName: " NID " }, aidc).value;
check("Other → typed name, no code", v.school === null && v.schoolName === "NID");
check("listed school ignores a stray typed name", checkPaperMeta({ ...ok, schoolName: "NID" }, aidc).value.schoolName === null);
check("Other is offered last, to AIDC only", schoolOptions(true).at(-1).value === "OTHER" && !schoolOptions().some((o) => o.value === "OTHER"));

console.log(failed ? `\n${failed} FAILED` : "\nAll passed");
process.exit(failed ? 1 : 0);
