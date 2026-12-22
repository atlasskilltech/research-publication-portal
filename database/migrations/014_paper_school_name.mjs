/**
 * 014_paper_school_name — school name typed by an external AIDC author who
 * chose "Other" on the submit form. Additive only:
 *
 *   research_papers.school_name   VARCHAR(200) NULL (NULL for every other paper;
 *                                 school_code is NULL when this is set)
 *
 * Existing rows are untouched. Idempotent.
 * Rollback (`down`) refuses while any paper has a typed school name.
 */
import { T } from "../../lib/db/tables.mjs";

export const description = "research_papers.school_name: typed school name when an AIDC author picks Other";
/** Tables this migration CREATES (none — collision preflight). */
export const tables = () => [];

export async function up(m) {
  await m.addColumn(T.papers, "school_name", "VARCHAR(200) NULL AFTER `school_code`");
}

export async function down(m) {
  if (!(await m.columnInfo(T.papers, "school_name"))) return;
  const n = Number((await m.db.one(`SELECT COUNT(*) AS n FROM \`${T.papers}\` WHERE school_name IS NOT NULL`)).n);
  if (n > 0) throw new Error(`${n} paper(s) have a typed school name — restore from backup instead.`);
  await m.db.query(`ALTER TABLE \`${T.papers}\` DROP COLUMN \`school_name\``);
  m.log(`  - column ${T.papers}.school_name`);
}
