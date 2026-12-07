/**
 * LYRA in-app agent — configuration (ATLAS Agent Standard v1). PURE: reads an
 * env object, never the network or the database, so every rule is tested
 * offline (scripts/test-lyra-agent.mjs).
 *
 *   voiceConfig(env)   SVAP v1.0 §21 timings, each CLAMPED to the protocol's
 *                      range (a typo can never produce a timer the protocol
 *                      does not allow). Handed to the browser as-is.
 *   agentLimits(env)   data-tool memory guard (≥ 10,000 rows per call),
 *                      per-turn reading budget, statement timeout, steps.
 *   llmConfig(env)     the language model (OpenAI-compatible): OPENAI_API_KEY,
 *                      LYRA_MODEL / OPENAI_MODEL, OPENAI_BASE_URL. Without a key
 *                      LYRA still answers deterministically from portal figures.
 *   policyFor(viewer)  per-role access policy (enabled, daily questions,
 *                      actions on/off, data read all / own / none), defaults in
 *                      code, overridable with LYRA_ACCESS_POLICY (JSON).
 */

export const SVAP_VERSION = "1.0";

// SVAP §21 — default / allowed range. Times are milliseconds.
export const VOICE_PARAMS = Object.freeze({
  endOfSpeechMs: { env: "LYRA_VOICE_END_OF_SPEECH_MS", def: 1300, min: 800, max: 2000 },
  noSpeechMs: { env: "LYRA_VOICE_NO_SPEECH_MS", def: 8000, min: 4000, max: 15000 },
  sessionIdleMs: { env: "LYRA_VOICE_SESSION_IDLE_MS", def: 8000, min: 5000, max: 20000 },
  maxUtteranceMs: { env: "LYRA_VOICE_MAX_UTTERANCE_MS", def: 60000, min: 20000, max: 120000 },
  bargeInMs: { env: "LYRA_VOICE_BARGE_IN_MS", def: 150, min: 50, max: 300 },
  confidence: { env: "LYRA_VOICE_CONFIDENCE", def: 0.6, min: 0.4, max: 0.8 },
  ttsRate: { env: "LYRA_VOICE_TTS_RATE", def: 1.0, min: 0.5, max: 2.0 },
  pttHoldMs: { env: "LYRA_VOICE_PTT_HOLD_MS", def: 350, min: 200, max: 1000 },
});

/** How a term is SPOKEN (applied to TTS text only). */
export const LEXICON = Object.freeze([
  { term: "LYRA", say: "Lyra" },
  { term: "ISDI", say: "I S D I" },
  { term: "ISME", say: "I S M E" },
  { term: "uGDX", say: "you G D X" },
  { term: "AIDC", say: "A I D C" },
  { term: "SPOC", say: "spock" },
  { term: "ATLAS", say: "Atlas" },
  { term: "DOI", say: "D O I" },
]);

const clamp = (v, p) => {
  const n = Number(v);
  if (v === undefined || v === null || v === "" || !Number.isFinite(n)) return p.def;
  return Math.min(p.max, Math.max(p.min, n));
};

export function voiceConfig(env = process.env) {
  const out = { svap: SVAP_VERSION };
  for (const [k, p] of Object.entries(VOICE_PARAMS)) out[k] = clamp(env[p.env], p);
  out.defaultLocale = /^[a-z]{2}-[A-Z]{2}$/.test(env.LYRA_VOICE_LOCALE || "") ? env.LYRA_VOICE_LOCALE : "en-IN";
  out.serverVoice = !!env.OPENAI_API_KEY && env.LYRA_TTS !== "off";
  out.serverTranscribe = !!env.OPENAI_API_KEY;
  out.lexicon = LEXICON.map((x) => ({ ...x }));
  out.agent = { key: "lyra", name: "LYRA", role: "Research Guide", greeting: "Hi, this is LYRA, your research guide." };
  return out;
}

const posInt = (v, def, min = 1) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isInteger(n) && n >= min ? n : def;
};

/** The data tool's memory guard is never below 10,000 rows per call (standard §3). */
export const MIN_ROW_MAX = 10_000;

export function agentLimits(env = process.env) {
  return {
    rowMax: Math.max(MIN_ROW_MAX, posInt(env.LYRA_DB_ROW_MAX, MIN_ROW_MAX)),
    turnFactsMax: posInt(env.LYRA_TURN_FACTS_MAX, 200_000, 10_000),
    statementTimeoutMs: posInt(env.LYRA_DB_TIMEOUT_MS, 20_000, 1000),
    maxSteps: posInt(env.LYRA_MAX_STEPS, 8),
    maxToolCalls: posInt(env.LYRA_MAX_TOOL_CALLS, 16),
    proposalTtlMin: posInt(env.LYRA_PROPOSAL_TTL_MIN, 30),
    confirmWindowSec: posInt(env.LYRA_CONFIRM_WINDOW_SEC, 600),
  };
}

export function llmConfig(env = process.env) {
  const key = String(env.OPENAI_API_KEY || "").trim();
  return {
    enabled: !!key,
    apiKey: key,
    baseUrl: String(env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: String(env.LYRA_MODEL || env.OPENAI_MODEL || "gpt-4o-mini"),
    transcribeModel: String(env.LYRA_TRANSCRIBE_MODEL || "whisper-1"),
    ttsModel: String(env.LYRA_TTS_MODEL || "gpt-4o-mini-tts"),
    ttsVoice: String(env.LYRA_TTS_VOICE || "nova"),
    timeoutMs: posInt(env.LYRA_LLM_TIMEOUT_MS, 60_000, 1000),
  };
}

// ---------------------------------------------------------------------------
// Per-role access policy (standard §9)
// ---------------------------------------------------------------------------

/** dataRead: "all" = every portal table; "own" = own rows of the scoped tables; "none". */
export const DEFAULT_POLICY = Object.freeze({
  administrator: { enabled: true, dailyQuestions: 0, actions: true, dataRead: "all" },
  programChair: { enabled: true, dailyQuestions: 300, actions: false, dataRead: "own" },
  editor: { enabled: true, dailyQuestions: 300, actions: true, dataRead: "own" },
  reviewer: { enabled: true, dailyQuestions: 200, actions: false, dataRead: "own" },
  faculty: { enabled: true, dailyQuestions: 150, actions: false, dataRead: "own" },
  student: { enabled: true, dailyQuestions: 100, actions: false, dataRead: "own" },
  author: { enabled: true, dailyQuestions: 50, actions: false, dataRead: "own" },
});

/** The role a viewer is judged by (strongest first). */
export function policyRole(viewer) {
  if (!viewer) return "administrator"; // MCP / key acting on its own never reaches here; kept total
  if (viewer.isAdmin) return "administrator";
  if (viewer.isAuthorAccount) return "author";
  const ar = viewer.assignmentRoles || [];
  if (ar.includes("EDITOR")) return "editor";
  if (viewer.isChair) return "programChair";
  if (ar.some((r) => ["DESK_REVIEWER", "PEER_REVIEWER", "SPOC"].includes(r))) return "reviewer";
  return String(viewer.baseType || "").toUpperCase() === "STUDENT" ? "student" : "faculty";
}

export function parsePolicy(env = process.env) {
  const out = {};
  let custom = {};
  try { custom = env.LYRA_ACCESS_POLICY ? JSON.parse(env.LYRA_ACCESS_POLICY) : {}; } catch { custom = {}; }
  for (const [role, def] of Object.entries(DEFAULT_POLICY)) {
    const c = custom && typeof custom[role] === "object" ? custom[role] : {};
    out[role] = {
      enabled: typeof c.enabled === "boolean" ? c.enabled : def.enabled,
      dailyQuestions: posInt(c.dailyQuestions, def.dailyQuestions, 0),
      actions: typeof c.actions === "boolean" ? c.actions : def.actions,
      dataRead: ["all", "own", "none"].includes(c.dataRead) ? c.dataRead : def.dataRead,
    };
  }
  // Only an administrator may ever read every table.
  for (const r of Object.keys(out)) if (r !== "administrator" && out[r].dataRead === "all") out[r].dataRead = "own";
  return out;
}

export function policyFor(viewer, env = process.env) {
  const role = policyRole(viewer);
  return { role, ...parsePolicy(env)[role] };
}
