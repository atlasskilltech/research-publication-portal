// Speech → text for browsers without a speech recogniser (SVAP fallback).
// POST raw audio (audio/webm, audio/ogg, audio/mp4 …, ≤ 10 MB) → { success, text }.
// Needs OPENAI_API_KEY; nothing is stored.
import { NextResponse } from "next/server";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { transcribe } from "@/lib/lyraChat/llm.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX = 10 * 1024 * 1024;

export async function POST(request) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  if (Number(request.headers.get("content-length") || 0) > MAX) return NextResponse.json({ success: false, error: "Recording too long." }, { status: 413, headers: NO_STORE });
  const type = String(request.headers.get("content-type") || "audio/webm").split(";")[0];
  if (!/^audio\//.test(type)) return NextResponse.json({ success: false, error: "Send audio." }, { status: 415, headers: NO_STORE });
  const buf = Buffer.from(await request.arrayBuffer());
  if (!buf.length || buf.length > MAX) return NextResponse.json({ success: false, error: "Empty or too long recording." }, { status: 400, headers: NO_STORE });
  try {
    const text = await transcribe(buf, type, { language: request.nextUrl.searchParams.get("lang") });
    return NextResponse.json({ success: !!text, text }, { headers: NO_STORE });
  } catch (e) {
    return errorResponse(e, "transcribe");
  }
}
