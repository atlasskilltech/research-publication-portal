/**
 * LYRA's language-model client (OpenAI-compatible HTTP API, configured by
 * OPENAI_API_KEY / LYRA_MODEL / OPENAI_BASE_URL — lib/lyraChat/config.mjs).
 *
 *   chat({ messages, tools })   one chat-completions call with tool calling
 *   transcribe(buffer, type)    speech → text (server fallback for browsers
 *                               with no SpeechRecognition)
 *   speak(text)                 text → mp3 (server TTS; the browser falls back
 *                               to a device voice when this fails)
 *
 * Nothing is stored; the key never leaves the server. Errors carry only a
 * short code, never the request body.
 */
import { llmConfig } from "./config.mjs";

export class LlmError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.status = status;
  }
}

async function call(path, init, cfg) {
  if (!cfg.enabled) throw new LlmError("No language model is configured (OPENAI_API_KEY).", 503);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, { ...init, signal: ctl.signal, headers: { Authorization: `Bearer ${cfg.apiKey}`, ...(init.headers || {}) } });
    if (!res.ok) throw new LlmError(`Language model error (${res.status})`, res.status === 429 ? 429 : 502);
    return res;
  } catch (e) {
    if (e instanceof LlmError) throw e;
    throw new LlmError(e?.name === "AbortError" ? "The language model took too long." : "Could not reach the language model.");
  } finally {
    clearTimeout(timer);
  }
}

export async function chat({ messages, tools = [], env = process.env, temperature = 0.2 }) {
  const cfg = llmConfig(env);
  const body = { model: cfg.model, messages, temperature, ...(tools.length ? { tools, tool_choice: "auto" } : {}) };
  const res = await call("/chat/completions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, cfg);
  const data = await res.json();
  const msg = data?.choices?.[0]?.message;
  if (!msg) throw new LlmError("The language model returned nothing.");
  return msg;
}

export async function transcribe(buffer, contentType = "audio/webm", { env = process.env, language = null } = {}) {
  const cfg = llmConfig(env);
  const ext = /ogg/.test(contentType) ? "ogg" : /mp4|m4a|aac/.test(contentType) ? "m4a" : /wav/.test(contentType) ? "wav" : /mpeg|mp3/.test(contentType) ? "mp3" : "webm";
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: contentType }), `speech.${ext}`);
  form.append("model", cfg.transcribeModel);
  if (language) form.append("language", String(language).slice(0, 2));
  const res = await call("/audio/transcriptions", { method: "POST", body: form }, cfg);
  const data = await res.json();
  return String(data?.text || "").trim();
}

export async function speak(text, { env = process.env, speed = 1 } = {}) {
  const cfg = llmConfig(env);
  const body = {
    model: cfg.ttsModel,
    voice: cfg.ttsVoice,
    input: String(text || "").slice(0, 4000),
    speed: Math.min(2, Math.max(0.5, Number(speed) || 1)),
    instructions: "Speak as a warm, clear Indian-English female research guide.",
  };
  const res = await call("/audio/speech", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, cfg);
  return Buffer.from(await res.arrayBuffer());
}
