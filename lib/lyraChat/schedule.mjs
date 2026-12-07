/**
 * When a LYRA MISSION runs next — the ONE schedule rule (pure, IST). Ported
 * from the reference implementation (AILA, ATLAS CRM utils/agentSchedule.js).
 *
 *   { every: "hourly",   minute }                 every hour at :mm
 *   { every: "daily",    hour, minute }           every day at hh:mm IST
 *   { every: "weekdays", hour, minute }           Mon–Fri at hh:mm IST (the university's working week)
 *   { every: "weekly",   hour, minute, weekday }  one day a week (0 = Sun … 6 = Sat)
 *   { every: "monthly",  hour, minute, day }      day 1–28 of the month
 *
 * Times are IST WALL CLOCK, read explicitly (never the process time zone). The
 * next run is always STRICTLY after `from`, so a mission that has just run is
 * never due again in the same minute. A missed run is SKIPPED, never replayed:
 * the sweep moves the due date forward from NOW, so a server that was down for
 * three mornings sends one briefing, not three.
 */
const IST = 330 * 60 * 1000;
export const EVERY = Object.freeze(["hourly", "daily", "weekdays", "weekly", "monthly"]);
export const DAY_NAMES = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);

const int = (v, lo, hi, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
};

/** A schedule as stored: every member validated, unknown keys dropped. Pure. */
export function normalizeSchedule(s) {
  const x = s && typeof s === "object" ? s : {};
  const every = EVERY.includes(x.every) ? x.every : "daily";
  const out = { every, minute: int(x.minute, 0, 59, 0) };
  if (every !== "hourly") out.hour = int(x.hour, 0, 23, 9);
  if (every === "weekly") out.weekday = int(x.weekday, 0, 6, 1);
  if (every === "monthly") out.day = int(x.day, 1, 28, 1);
  return out;
}

const parts = (d) => {
  const t = new Date(d.getTime() + IST);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), h: t.getUTCHours(), mi: t.getUTCMinutes(), wd: t.getUTCDay() };
};
const at = (y, m, d, h, mi) => new Date(Date.UTC(y, m, d, h, mi) - IST);

/** The next instant this schedule fires, strictly after `from`. Pure. */
export function nextRun(schedule, from = new Date()) {
  const s = normalizeSchedule(schedule);
  const now = from instanceof Date && !Number.isNaN(from.getTime()) ? from : new Date();
  const p = parts(now);
  if (s.every === "hourly") {
    let c = at(p.y, p.m, p.d, p.h, s.minute);
    if (c <= now) c = new Date(c.getTime() + 3600 * 1000);
    return c;
  }
  if (s.every === "monthly") {
    let c = at(p.y, p.m, s.day, s.hour, s.minute);
    if (c <= now) c = at(p.y, p.m + 1, s.day, s.hour, s.minute);
    return c;
  }
  for (let i = 0; i < 9; i++) {
    const c = at(p.y, p.m, p.d + i, s.hour, s.minute);
    if (c <= now) continue;
    const wd = parts(c).wd;
    if (s.every === "weekdays" && (wd === 0 || wd === 6)) continue;
    if (s.every === "weekly" && wd !== s.weekday) continue;
    return c;
  }
  return new Date(now.getTime() + 24 * 3600 * 1000);
}

const pad = (n) => String(n).padStart(2, "0");
const clock = (h, mi) => `${pad(h % 12 === 0 ? 12 : h % 12)}:${pad(mi)} ${h >= 12 ? "PM" : "AM"}`;

/** A schedule in words: "Every weekday (Mon–Fri) at 09:00 AM IST". Pure. */
export function describeSchedule(schedule) {
  const s = normalizeSchedule(schedule);
  if (s.every === "hourly") return `Every hour at :${pad(s.minute)}`;
  const t = `${clock(s.hour, s.minute)} IST`;
  if (s.every === "daily") return `Every day at ${t}`;
  if (s.every === "weekdays") return `Every weekday (Mon–Fri) at ${t}`;
  if (s.every === "weekly") return `Every ${DAY_NAMES[s.weekday]} at ${t}`;
  return `On day ${s.day} of every month at ${t}`;
}
