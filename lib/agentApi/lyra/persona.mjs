/**
 * LYRA — the Research Publication portal's own agent persona, as registered in
 * ATLAS IntelligenceOS (src/lib/portals/portalAgents.js, id "research").
 *
 * The avatar is the approved art from IntelligenceOS (public/agents/lyra.svg),
 * copied byte-for-byte into this app's public/agents/lyra.svg — never redrawn.
 *
 * Plain data + pure helpers: no framework or DB imports (used by the Agent API
 * handler, the admin page and the Node test scripts).
 */
export const LYRA = Object.freeze({
  name: "LYRA",
  meaning: "Literature & Your Research Assistant",
  role: "Research Guide · Research Publication",
  color: "#be123c",
  portal: "ATLAS Research Publication",
  avatarPath: "/agents/lyra.svg",
});

/** The branded Agent API action ids (docs/ATLAS_PORTAL_AGENTS.md). */
export const LYRA_ACTION_IDS = Object.freeze({
  ask: "ask_lyra",
  brain: "lyra_brain",
  memory: "lyra_memory",
  activity: "lyra_activity",
});

export const DEFAULT_SITE_URL = "https://research.atlasskilltech.app";

const siteBase = (site) => {
  const s = String(site || "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^\s/]+/i.test(s) ? s : DEFAULT_SITE_URL;
};

/** Manifest `agent` block (AGENT_ACTIVITY.md C1: avatarUrl is an absolute URL). */
export function manifestAgent(site) {
  return {
    name: LYRA.name,
    meaning: LYRA.meaning,
    role: LYRA.role,
    color: LYRA.color,
    avatarUrl: `${siteBase(site)}${LYRA.avatarPath}`,
  };
}

/** The `persona` object every LYRA answer carries. */
export const personaInfo = () => ({ name: LYRA.name, meaning: LYRA.meaning, role: LYRA.role, color: LYRA.color, portal: LYRA.portal });
