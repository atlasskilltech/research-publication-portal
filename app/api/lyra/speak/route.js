// Text → speech (server voice). POST { text, rate? } → audio/mpeg.
// The page falls back to a device voice when this answers an error (no
// OPENAI_API_KEY, LYRA_TTS=off, provider down). Nothing is stored.
import { NextResponse } from "next/server";
import { lyraViewer, errorResponse, NO_STORE } from "@/lib/lyraChat/session";
import { speak } from "@/lib/lyraChat/llm.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  const { viewer, res } = await lyraViewer();
  if (!viewer) return res;
  if (process.env.LYRA_TTS === "off") return NextResponse.json({ error: "Server voice is off." }, { status: 503, headers: NO_STORE });
  const body = await request.json().catch(() => null);
  const text = String(body?.text || "").trim();
  if (!text) return NextResponse.json({ error: "Nothing to say." }, { status: 400, headers: NO_STORE });
  try {
    const audio = await speak(text.slice(0, 2000), { speed: body?.rate });
    return new NextResponse(audio, { headers: { ...NO_STORE, "Content-Type": "audio/mpeg" } });
  } catch (e) {
    return errorResponse(e, "speak");
  }
}
