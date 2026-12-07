// LYRA MCP server (Model Context Protocol, streamable HTTP, JSON-RPC) — https://<host>/mcp
//
// Authenticated ONLY by a personal access token (Authorization: Bearer lyra_mcp_…),
// minted on LYRA → Connect AI tools; never by the session cookie. Every call acts
// as the token's owner (lib/lyraChat/mcp.mjs). This path is outside /api/* so the
// browser-CSRF middleware does not apply — no cookies are involved.
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { programChairEmails } from "@/lib/config/env";
import { createMcpHandler, MAX_BODY } from "@/lib/lyraChat/mcp.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEY = Symbol.for("rpp.lyra.mcp");
const handler = () => (globalThis[KEY] ||= createMcpHandler({
  db,
  chairEmails: programChairEmails,
  onError: (where, e) => console.error(`mcp ${where}:`, e?.code || e?.message),
}));

const clientIp = (request) => {
  const xff = request.headers.get("x-forwarded-for");
  return (xff ? xff.split(",")[0] : request.headers.get("x-real-ip") || "").trim() || null;
};

async function serve(request) {
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY * 4) {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Request too large" } }, { status: 413 });
  }
  const body = request.method === "POST" ? await request.text() : "";
  const r = await handler()({ method: request.method, headers: request.headers, body, ip: clientIp(request) });
  if (r.body === null) return new NextResponse(null, { status: r.status, headers: r.headers });
  return NextResponse.json(r.body, { status: r.status, headers: r.headers });
}

export const GET = serve;
export const POST = serve;
export const DELETE = serve;
