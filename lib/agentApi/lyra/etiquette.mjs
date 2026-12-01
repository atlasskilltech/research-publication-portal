/**
 * LYRA etiquette — PURE helpers (ATLAS IntelligenceOS
 * docs/AGENT_ETIQUETTE_AND_MEMORY.md Part A).
 *
 *   A1 time-of-day greeting: the person's IANA zone (IntelligenceOS sends
 *      X-IntelligenceOS-Timezone), else Asia/Kolkata; bands 05–11 Good morning,
 *      12–16 Good afternoon, 17–21 Good evening, 22–04 Hello; unreadable → Hello.
 *   A2 Indian formats: Indian digit grouping, "27 Nov 2026".
 */
export const DEFAULT_TZ = "Asia/Kolkata";

/** A valid IANA zone, else IST. */
export function resolveTimeZone(tz) {
  const z = typeof tz === "string" ? tz.trim() : "";
  if (!z || z.length > 64) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat("en", { timeZone: z }).format(0);
    return z;
  } catch {
    return DEFAULT_TZ;
  }
}

/** Local hour (0–23) of `now` in `tz`, or null when the clock is unreadable. */
export function localHour(now, tz) {
  const t = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(t)) return null;
  try {
    const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: resolveTimeZone(tz), hour: "2-digit", hourCycle: "h23" }).format(new Date(t)));
    return Number.isInteger(h) && h >= 0 && h <= 23 ? h : null;
  } catch {
    return null;
  }
}

/** "Good morning" | "Good afternoon" | "Good evening" | "Hello" (never "Good night"). */
export function greetingFor(now = new Date(), tz = DEFAULT_TZ) {
  const h = localHour(now, tz);
  if (h === null) return "Hello";
  if (h >= 5 && h < 12) return "Good morning";
  if (h >= 12 && h < 17) return "Good afternoon";
  if (h >= 17 && h < 22) return "Good evening";
  return "Hello";
}

/** "<Greeting>, <FirstName>!" or "<Greeting>!". */
export function greetLine(name, now = new Date(), tz = DEFAULT_TZ) {
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  const g = greetingFor(now, tz);
  return first && !first.includes("@") ? `${g}, ${first}!` : `${g}!`;
}

/** "3:30 PM IST"-style local time text for the person's zone. */
export function localTimeText(now = new Date(), tz = DEFAULT_TZ) {
  const zone = resolveTimeZone(tz);
  const time = new Intl.DateTimeFormat("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit", hour12: true }).format(now).toUpperCase();
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short", year: "numeric" }).format(now);
  return `${date}, ${time} ${zone === DEFAULT_TZ ? "IST" : zone}`;
}

/** Indian digit grouping (1,25,000). */
export const fmtNum = (n) => (Number.isFinite(Number(n)) ? Number(n).toLocaleString("en-IN") : "?");
/** "1 paper" / "3 papers". */
export const plural = (n, one, many = `${one}s`) => `${fmtNum(n)} ${Number(n) === 1 ? one : many}`;
