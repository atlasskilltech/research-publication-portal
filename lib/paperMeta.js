/**
 * Paper submission metadata rules: one pure module used by the submit form
 * (instant messages) and by the server (lib/validation.js, the real gate).
 *
 * Every field is mandatory. External AIDC authors may pick "Other" as the
 * school and type its name; it is stored in research_papers.school_name with
 * school_code NULL (their reference ID is always AIDC-…, see lib/paperRef.mjs).
 */
import { SCHOOLS } from "./constants.js";

export const OTHER_SCHOOL = "OTHER";
export const MAX_SCHOOL_NAME = 200;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const asString = (v) => (typeof v === "string" ? v.trim() : "");

/** School drop-down options; "Other" only where it is allowed. */
export function schoolOptions(allowOther = false) {
  return [
    { value: "", label: "Select…" },
    ...Object.values(SCHOOLS).map((s) => ({ value: s.code, label: `${s.code} · ${s.name}` })),
    ...(allowOther ? [{ value: OTHER_SCHOOL, label: "Other" }] : []),
  ];
}

/**
 * Returns { value, fields }: the normalized submission and a map of messages
 * ({} when valid). Author messages are keyed per row, e.g. "authors.0.email".
 */
export function checkPaperMeta(body, { allowOther = false } = {}) {
  const title = asString(body?.title);
  const abstract = asString(body?.abstract);
  const schoolChoice = asString(body?.school);
  const isOther = allowOther && schoolChoice === OTHER_SCHOOL;
  const schoolName = isOther ? asString(body?.schoolName) : null;

  let keywords = [];
  if (Array.isArray(body?.keywords)) keywords = body.keywords;
  else if (typeof body?.keywords === "string") keywords = body.keywords.split(",");
  keywords = keywords.map(asString).filter(Boolean).slice(0, 30);

  const authors = (Array.isArray(body?.authors) ? body.authors : []).map((a, i) => ({
    fullName: asString(a?.fullName),
    email: asString(a?.email).toLowerCase(),
    affiliation: asString(a?.affiliation),
    isCorresponding: a?.isCorresponding === true,
    order: i,
  }));

  const fields = {};
  if (title.length < 2) fields.title = "Enter a paper title.";
  else if (title.length > 300) fields.title = "Title is too long (300 characters at most).";
  if (!abstract) fields.abstract = "Enter an abstract.";
  else if (abstract.length > 20000) fields.abstract = "Abstract is too long.";
  if (!keywords.length) fields.keywords = "Enter at least one keyword.";
  else if (keywords.some((k) => k.length > 60)) fields.keywords = "A keyword is too long.";

  if (!schoolChoice) fields.school = "Select a school.";
  else if (!isOther && !Object.hasOwn(SCHOOLS, schoolChoice)) fields.school = "Unknown school.";
  if (isOther) {
    if (schoolName.length < 2) fields.schoolName = "Enter the name of your school.";
    else if (schoolName.length > MAX_SCHOOL_NAME) fields.schoolName = `School name is too long (${MAX_SCHOOL_NAME} characters at most).`;
  }

  if (!authors.length) fields.authors = "Add at least one author.";
  else if (authors.length > 50) fields.authors = "A submission can list at most 50 authors.";
  else {
    authors.forEach((a, i) => {
      if (a.fullName.length < 2) fields[`authors.${i}.fullName`] = "Enter the author's name.";
      else if (a.fullName.length > 300) fields[`authors.${i}.fullName`] = "Name is too long.";
      if (!a.email) fields[`authors.${i}.email`] = "Enter the author's email.";
      else if (!EMAIL_RE.test(a.email) || a.email.length > 254) fields[`authors.${i}.email`] = "Enter a valid email address.";
      if (!a.affiliation) fields[`authors.${i}.affiliation`] = "Enter the author's affiliation.";
      else if (a.affiliation.length > 500) fields[`authors.${i}.affiliation`] = "Affiliation is too long.";
    });
    if (authors.filter((a) => a.isCorresponding).length !== 1) {
      fields.corresponding = "Select exactly one corresponding author.";
    }
  }

  return {
    value: { title, abstract, keywords, school: isOther ? null : schoolChoice, schoolName, authors },
    fields,
  };
}
