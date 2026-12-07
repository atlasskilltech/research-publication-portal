/**
 * LYRA MCP server — Model Context Protocol over streamable HTTP (JSON-RPC 2.0),
 * ATLAS Agent Standard v1 §5. Framework-free (the Next route app/mcp/route.js
 * and the tests call the same handler).
 *
 *   POST /mcp   Authorization: Bearer lyra_mcp_…   (a personal access token)
 *     initialize · ping · tools/list · tools/call · resources/list ·
 *     resources/read · prompts/list · prompts/get · notifications/* (202)
 *   GET  /mcp   405 (no server-initiated stream)
 *
 * Every call acts AS the token's owner: the same Agent API read actions with
 * the same `allow` rules and SQL scope, the same role policy, the same data
 * tool gates. `lyra_ask` is PROPOSE-ONLY: a change is only prepared on the
 * ledger and runs when the person confirms it (in the portal, or with
 * `lyra_confirm`). Every call is written to research_agent_api_log
 * (method "MCP", agent "mcp", acting_email = the owner).
 */
import { resolveViewer } from "../agentApi/access.mjs";
import { actionAllowed, ActionError } from "../agentApi/actions.mjs";
import { callAs, lyraState } from "../agentApi/lyra/actions.mjs";
import { LYRA } from "../agentApi/lyra/persona.mjs";
import { logApiRequest } from "../agentApi/keys.mjs";
import { policyFor } from "./config.mjs";
import { loadAgentSettings } from "./settings.mjs";
import { resolveToken } from "./mcpTokens.mjs";
import { ask, READ_TOOL_ACTIONS, readToolSchemas } from "./engine.mjs";
import { runDataTool, DATA_OPS } from "./dataTool.mjs";
import { confirm, cancel, listActions, LYRA_KEY } from "./ledger.mjs";
import { searchDocs, docFiles, readDoc } from "./knowledge.mjs";
import { listMemory } from "./store.mjs";

export const PROTOCOL_VERSIONS = Object.freeze(["2025-06-18", "2025-03-26", "2024-11-05"]);
export const SERVER_INFO = Object.freeze({ name: "atlas-research-lyra", title: "ATLAS Research — LYRA", version: "1.0.0" });
export const MAX_BODY = 200_000;

const rpcError = (id, code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const rpcResult = (id, result) => ({ jsonrpc: "2.0", id, result });
const text = (obj) => ({ content: [{ type: "text", text: typeof obj === "string" ? obj : JSON.stringify(obj, null, 2) }] });

export const INSTRUCTIONS = `${LYRA.name} (${LYRA.meaning}) is the ATLAS Research Publication portal's agent. Every tool acts as the token's owner and returns only what they can see in the portal. Use research_* tools for papers, reviews, revisions, decisions, approvals, publications, volumes and achievements; lyra_database for raw, paged, read-only table reads (op=list first); lyra_search_docs to explain how the portal works; lyra_ask for a plain-language question. lyra_ask never makes a change: it only PREPARES one, which runs when the person confirms it in the portal or with lyra_confirm.`;

/** Tool list for this person. */
export function toolsFor(viewer, policy) {
  const research = readToolSchemas(viewer).map((t) => ({
    name: `research_${t.function.name}`,
    description: t.function.description,
    inputSchema: t.function.parameters,
    annotations: { readOnlyHint: true },
  }));
  const own = [
    {
      name: "lyra_ask",
      description: `Ask ${LYRA.name} a question in plain language. ${LYRA.name} answers from live portal data within your access. In Agent mode (default when your role may make changes) a requested change is only PREPARED and returned with its id — it runs when you call lyra_confirm (or confirm it in the portal).`,
      inputSchema: { type: "object", properties: { question: { type: "string" }, mode: { type: "string", enum: ["chat", "agent"], description: "chat = read-only; agent = may prepare changes." } }, required: ["question"] },
    },
    {
      name: "lyra_confirm",
      description: "Run a change LYRA prepared (by its proposal id). Only the person who asked can confirm; it runs through the portal's own rules.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    {
      name: "lyra_cancel",
      description: "Cancel a change LYRA prepared.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    },
    {
      name: "lyra_proposals",
      description: "List the changes LYRA prepared for you and their status.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    },
    {
      name: "lyra_search_docs",
      description: "Search the portal's own documentation (roles, workflow, review rules, sign-in, Agent API …).",
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      annotations: { readOnlyHint: true },
    },
    {
      name: "lyra_brain",
      description: `${LYRA.name}'s snapshot of the portal: counts and observations (what needs attention + the fix), within your access.`,
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
    },
  ];
  if (policy.dataRead !== "none") {
    own.push({
      name: "lyra_database",
      description: `Read-only portal tables (${policy.dataRead === "all" ? "every table" : "your own rows"}). op=${DATA_OPS.join("|")}. Paged: pass offset=nextSkip to continue. Secret columns are never returned.`,
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: [...DATA_OPS] }, table: { type: "string" }, columns: { type: "array", items: { type: "string" } }, column: { type: "string" },
          filters: { type: "array", items: { type: "object" } }, group_by: { type: "array", items: { type: "string" } }, aggregates: { type: "array", items: { type: "object" } },
          order_by: { type: "string" }, order_dir: { type: "string", enum: ["asc", "desc"] }, limit: { type: "integer" }, offset: { type: "integer" },
        },
        required: ["op"],
      },
      annotations: { readOnlyHint: true },
    });
  }
  return [...own, ...research];
}

export function resourcesFor() {
  return [
    { uri: "research://lyra/brain", name: "LYRA brain", description: "What needs attention, within your access", mimeType: "application/json" },
    { uri: "research://lyra/memory", name: "LYRA memory", description: "Taught organisation rules and your preferences", mimeType: "application/json" },
    ...docFiles().map((f) => ({ uri: `research://docs/${f}`, name: f, description: "Portal documentation", mimeType: "text/markdown" })),
  ];
}

export const PROMPTS = Object.freeze([
  { name: "daily_briefing", description: "What needs my attention in the research portal today?", arguments: [] },
  { name: "paper_lookup", description: "Everything I can see about one paper", arguments: [{ name: "ref", description: "Reference ID, e.g. ISDI-2026-0001", required: true }] },
  { name: "review_queue", description: "My review assignments, deadlines and anything overdue", arguments: [] },
  { name: "explain", description: "Explain how part of the portal works, from its documentation", arguments: [{ name: "topic", description: "e.g. the review workflow, Program Chair approval", required: true }] },
]);

export function promptText(name, args = {}) {
  if (name === "daily_briefing") return "Call lyra_brain, then summarise what needs my attention today, most urgent first, with the suggested fix for each.";
  if (name === "paper_lookup") return `Look up ${String(args.ref || "").slice(0, 40)} with research_get_submission and summarise its status, review progress, decisions and next step.`;
  if (name === "review_queue") return "Call research_list_review_assignments with mine=true and list my assignments with deadlines, flagging overdue ones.";
  if (name === "explain") return `Use lyra_search_docs to explain: ${String(args.topic || "").slice(0, 200)}. Cite the source documents.`;
  return null;
}

const bearer = (h) => {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(String(h || ""));
  return m ? m[1] : null;
};

async function callTool(name, args, ctx) {
  const { db, viewer, policy } = ctx;
  if (name === "lyra_ask") {
    const r = await ask({ db, viewer, question: args.question, mode: args.mode === "chat" ? "chat" : "agent", source: "mcp", proposeOnly: true, timeZone: ctx.timeZone });
    const proposals = r.blocks.filter((b) => b.type === "action_card");
    return text({ answer: r.answer, mode: r.mode, ...(r.needsAgent ? { needsAgent: r.needsAgent } : {}), waiting_for_confirmation: proposals.map((p) => ({ id: p.id, summary: p.summary, status: p.status })), sources: r.sources });
  }
  if (name === "lyra_confirm") {
    if (!policy.actions) throw new ActionError(403, "Changes are switched off for your role.");
    return text(await confirm(db, viewer, String(args.id || "")));
  }
  if (name === "lyra_cancel") return text(await cancel(db, viewer, String(args.id || "")));
  if (name === "lyra_proposals") return text({ proposals: await listActions(db, viewer) });
  if (name === "lyra_search_docs") return text({ results: searchDocs(String(args.query || "")) });
  if (name === "lyra_brain") return text(await lyraState().brain.get(db, viewer));
  if (name === "lyra_database") {
    if (policy.dataRead === "none") throw new ActionError(403, "Raw table reads are switched off for your role.");
    return text(await runDataTool({ db, viewer, dataRead: policy.dataRead, args }));
  }
  if (name.startsWith("research_")) {
    const id = name.slice("research_".length);
    const a = READ_TOOL_ACTIONS.find((x) => x.id === id);
    if (!a || !actionAllowed(a, viewer)) throw new ActionError(404, `Unknown tool ${name}`);
    const query = Object.fromEntries(Object.entries(args || {}).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
    const body = await callAs({ db, key: LYRA_KEY, viewer, timeZone: ctx.timeZone, agent: "mcp", runId: null }, id, query);
    if (body === null) throw new ActionError(403, "Not part of your portal access.");
    return text(body);
  }
  throw new ActionError(404, `Unknown tool ${name}`);
}

async function readResource(uri, ctx) {
  if (uri === "research://lyra/brain") return { uri, mimeType: "application/json", text: JSON.stringify(await lyraState().brain.get(ctx.db, ctx.viewer), null, 2) };
  if (uri === "research://lyra/memory") return { uri, mimeType: "application/json", text: JSON.stringify(await listMemory(ctx.db, ctx.viewer), null, 2) };
  const m = /^research:\/\/docs\/(.+)$/.exec(uri);
  if (m) {
    const body = readDoc(decodeURIComponent(m[1]));
    if (body !== null) return { uri, mimeType: "text/markdown", text: body };
  }
  return null;
}

/**
 * createMcpHandler({ db, chairEmails }) → handle({ method, headers, body, ip })
 * → { status, body (object | null), headers }
 */
export function createMcpHandler({ db, chairEmails = () => [], onError = () => {} }) {
  return async function handle(req) {
    const method = String(req.method || "POST").toUpperCase();
    const hdr = { "Cache-Control": "no-store" };
    if (method === "GET" || method === "DELETE") return { status: 405, body: { error: "Use POST with JSON-RPC." }, headers: { ...hdr, Allow: "POST" } };
    if (method !== "POST") return { status: 405, body: { error: "Method not allowed" }, headers: { ...hdr, Allow: "POST" } };

    const token = bearer(req.headers.get("authorization"));
    let who = null;
    try { who = token ? await resolveToken(db, token) : null; } catch (e) { onError("token", e); return { status: 500, body: rpcError(null, -32603, "Internal error"), headers: hdr }; }
    if (!who) {
      await logApiRequest(db, { method: "MCP", path: "/mcp", action: "auth", agent: "mcp", status: 401, ip: req.ip }).catch(() => {});
      return { status: 401, body: rpcError(null, -32001, "Missing or invalid token. Create one in the portal: LYRA → Connect AI tools."), headers: { ...hdr, "WWW-Authenticate": 'Bearer realm="atlas-research-mcp"' } };
    }
    let viewer;
    try {
      const list = typeof chairEmails === "function" ? chairEmails() : chairEmails;
      viewer = await resolveViewer(db, who.email, { chairEmails: list || [] });
    } catch (e) {
      return { status: 403, body: rpcError(null, -32003, e instanceof ActionError ? e.message : "Account not available."), headers: hdr };
    }
    await loadAgentSettings(db);
    const policy = policyFor(viewer);
    if (!policy.enabled) return { status: 403, body: rpcError(null, -32003, `${LYRA.name} is switched off for your role.`), headers: hdr };

    const raw = typeof req.body === "string" ? req.body : "";
    if (raw.length > MAX_BODY) return { status: 413, body: rpcError(null, -32600, "Request too large"), headers: hdr };
    let msg;
    try { msg = JSON.parse(raw); } catch { return { status: 400, body: rpcError(null, -32700, "Parse error"), headers: hdr }; }
    const ctx = { db, viewer, policy, timeZone: req.headers.get("x-timezone") || null };
    const batch = Array.isArray(msg);
    const list = batch ? msg : [msg];
    const out = [];
    for (const m of list) {
      const r = await handleOne(m, ctx, req, onError);
      if (r) out.push(r);
    }
    if (!out.length) return { status: 202, body: null, headers: hdr };
    return { status: 200, body: batch ? out : out[0], headers: { ...hdr, "Content-Type": "application/json" } };
  };

  async function handleOne(m, ctx, req, onError) {
    if (!m || typeof m !== "object" || m.jsonrpc !== "2.0" || typeof m.method !== "string") return rpcError(m?.id, -32600, "Invalid request");
    const isNote = m.id === undefined || m.id === null;
    const log = (action, status) => logApiRequest(db, { method: "MCP", path: "/mcp", action: String(action).slice(0, 64), agent: "mcp", actingEmail: ctx.viewer.email, status, ip: req.ip }).catch(() => {});
    if (isNote) return null; // notifications/initialized, notifications/cancelled …
    const p = m.params && typeof m.params === "object" ? m.params : {};
    try {
      switch (m.method) {
        case "initialize": {
          const v = PROTOCOL_VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOL_VERSIONS[0];
          await log("initialize", 200);
          return rpcResult(m.id, { protocolVersion: v, capabilities: { tools: { listChanged: false }, resources: { listChanged: false }, prompts: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
        }
        case "ping": return rpcResult(m.id, {});
        case "tools/list": return rpcResult(m.id, { tools: toolsFor(ctx.viewer, ctx.policy) });
        case "tools/call": {
          const name = String(p.name || "");
          if (!toolsFor(ctx.viewer, ctx.policy).some((t) => t.name === name)) { await log(name || "tools/call", 404); return rpcError(m.id, -32602, `Unknown tool ${name}`); }
          try {
            const r = await callTool(name, p.arguments && typeof p.arguments === "object" ? p.arguments : {}, ctx);
            await log(name, 200);
            return rpcResult(m.id, r);
          } catch (e) {
            const status = e?.status || 500;
            await log(name, status);
            if (status >= 500 && !(e instanceof ActionError)) onError("tool", e);
            return rpcResult(m.id, { isError: true, content: [{ type: "text", text: e instanceof ActionError || e?.status ? e.message : "The tool failed." }] });
          }
        }
        case "resources/list": return rpcResult(m.id, { resources: resourcesFor() });
        case "resources/read": {
          const r = await readResource(String(p.uri || ""), ctx);
          await log("resources/read", r ? 200 : 404);
          return r ? rpcResult(m.id, { contents: [r] }) : rpcError(m.id, -32002, "Resource not found");
        }
        case "prompts/list": return rpcResult(m.id, { prompts: PROMPTS });
        case "prompts/get": {
          const t = promptText(String(p.name || ""), p.arguments || {});
          if (!t) return rpcError(m.id, -32602, "Unknown prompt");
          return rpcResult(m.id, { description: PROMPTS.find((x) => x.name === p.name).description, messages: [{ role: "user", content: { type: "text", text: t } }] });
        }
        default: return rpcError(m.id, -32601, `Method not found: ${m.method}`);
      }
    } catch (e) {
      onError(m.method, e);
      return rpcError(m.id, -32603, "Internal error");
    }
  }
}

