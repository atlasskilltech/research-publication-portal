/**
 * STANDARD VOICE AGENT PROTOCOL (SVAP v1.0) — LYRA's browser voice runtime,
 * ported from the reference implementation (ATLAS CRM, AILA: public/js/svap.js).
 *
 *   capture(opts)   continuous speech recognition with interim results;
 *                   auto-send after the end-of-speech silence (the timer
 *                   RESETS whenever speech resumes), a no-speech timeout, a
 *                   max-utterance cap, send-now / cancel / detach, and a
 *                   confidence read-out. Browsers with no recogniser record
 *                   (echo-cancelled) and are transcribed on the server
 *                   (/api/lyra/transcribe), endpointed on our own level meter.
 *   speakable(t)    what may be SPOKEN: the pronunciation lexicon applied,
 *                   URLs / markup / emoji dropped, emails, phone numbers and
 *                   long IDs never read aloud ("the number on screen").
 *
 * Every timing comes from the config the server hands the page
 * (lib/lyraChat/config.mjs voiceConfig, env-overridable and clamped) — nothing
 * here is hard-coded beyond the protocol's own defaults.
 */

export const DEFAULTS = Object.freeze({
  endOfSpeechMs: 1300, noSpeechMs: 8000, sessionIdleMs: 8000, maxUtteranceMs: 60000,
  bargeInMs: 150, confidence: 0.6, ttsRate: 1.0, pttHoldMs: 350, defaultLocale: "en-IN", lexicon: [],
});

export function voiceCfg(src) {
  const c = src || {};
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = c[k] == null ? DEFAULTS[k] : c[k];
  out.serverVoice = !!c.serverVoice;
  out.serverTranscribe = !!c.serverTranscribe;
  return out;
}

export const STATE_LABEL = Object.freeze({ idle: "Idle", listening: "Listening", thinking: "Thinking", speaking: "Speaking" });

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function speakable(text, cfg = {}) {
  let s = String(text || "");
  s = s.replace(/https?:\/\/\S+/g, " the link on screen ");
  s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "the email on screen");
  s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "the I D on screen");
  s = s.replace(/(\+?\d[\d\s-]{8,}\d)/g, (m) => (m.replace(/\D/g, "").length >= 10 ? "the number on screen" : m));
  s = s.replace(/\b\d{6,}\b/g, "the I D on screen");
  s = s.replace(/₹\s?/g, "rupees ");
  s = s.replace(/[\u{1F300}-\u{1FAFF}☀-➿️]/gu, "").replace(/[*_#`>|]/g, " ").replace(/["“”]/g, "");
  const lex = [...(cfg.lexicon || [])].sort((a, b) => String(b.term).length - String(a.term).length);
  for (const x of lex) {
    if (!x?.term || !x?.say) continue;
    s = s.replace(new RegExp(`(^|[^A-Za-z0-9])${escRe(x.term)}(?![A-Za-z0-9])`, "g"), (_m, pre) => pre + x.say);
  }
  return s.replace(/\s+/g, " ").trim();
}

/** Split speech into sentences (each spoken separately so barge-in is fast). */
export function sentences(text) {
  return String(text || "").match(/[^.!?।]+[.!?।]+|\S[^.!?।]*$/g)?.map((s) => s.trim()).filter(Boolean) || [];
}

/**
 * capture({ cfg, lang, autoSend, transcribeUrl, onStart, onInterim, onFinal(text, info), onNoSpeech, onError(code), onEnd })
 * → { sendNow(), cancel(), detach(), on() } | null
 */
export function capture(o = {}) {
  if (typeof window === "undefined") return null;
  const cfg = voiceCfg(o.cfg);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) return captureSR(SR, o, cfg);
  if (navigator.mediaDevices?.getUserMedia && window.MediaRecorder && cfg.serverTranscribe) return captureRec(o, cfg);
  o.onError?.("unsupported");
  return null;
}

function captureSR(SR, o, cfg) {
  let rec;
  try {
    rec = new SR();
    rec.lang = o.lang || cfg.defaultLocale;
    rec.interimResults = true;
    rec.continuous = true;
    rec.maxAlternatives = 1;
  } catch {
    o.onError?.("start");
    return null;
  }
  const st = { on: false, ended: false, reason: null, finalText: "", interim: "", minConf: 1, err: null };
  let tNo = null, tEnd = null, tMax = null;
  const clr = () => { clearTimeout(tNo); clearTimeout(tEnd); clearTimeout(tMax); tNo = tEnd = tMax = null; };
  const finish = (reason, hard) => {
    if (st.reason || st.ended) return;
    st.reason = reason;
    clr();
    try { if (hard && rec.abort) rec.abort(); else rec.stop(); } catch { /* already ended */ }
  };
  rec.onresult = (ev) => {
    let fin = "", inter = "";
    for (let i = 0; i < ev.results.length; i++) {
      const r = ev.results[i];
      const alt = r && r[0];
      if (!alt) continue;
      if (r.isFinal) {
        fin += alt.transcript;
        const c = Number(alt.confidence);
        if (c > 0 && c < st.minConf) st.minConf = c;
      } else inter += alt.transcript;
    }
    st.finalText = fin;
    st.interim = inter;
    if (st.reason) return;
    clearTimeout(tNo); tNo = null;
    if (o.autoSend !== false) { clearTimeout(tEnd); tEnd = setTimeout(() => finish("end_of_speech"), cfg.endOfSpeechMs); }
    if (!tMax) tMax = setTimeout(() => finish("max_utterance"), cfg.maxUtteranceMs);
    o.onInterim?.(`${fin} ${inter}`.replace(/\s+/g, " ").trim());
  };
  rec.onerror = (ev) => {
    const e = ev?.error;
    if (e === "not-allowed" || e === "service-not-allowed") st.err = "denied";
    else if (e === "audio-capture") st.err = "no_device";
    else if (e === "network") st.err = "network";
    else if (e && e !== "aborted" && e !== "no-speech") st.err = "stt";
  };
  rec.onend = () => {
    if (st.ended) return;
    st.ended = true;
    clr();
    st.on = false;
    const text = `${st.finalText} ${st.interim}`.replace(/\s+/g, " ").trim();
    if (st.reason === "cancel" || st.reason === "detach") { o.onEnd?.({ reason: st.reason, text }); return; }
    if (st.err && !text) { o.onError?.(st.err); o.onEnd?.({ reason: "error", error: st.err }); return; }
    if (text) o.onFinal?.(text, { reason: st.reason || "end", lowConfidence: st.minConf < 1 && st.minConf < cfg.confidence, confidence: st.minConf < 1 ? st.minConf : null });
    else o.onNoSpeech?.({ reason: st.reason || "no_speech" });
    o.onEnd?.({ reason: st.reason || "end" });
  };
  try { rec.start(); } catch { o.onError?.("start"); return null; }
  st.on = true;
  tNo = setTimeout(() => finish("no_speech", true), o.noSpeechMs || cfg.noSpeechMs);
  o.onStart?.();
  return {
    sendNow: () => { if (st.on) finish("space_send"); },
    cancel: () => { if (st.on) finish("cancel", true); },
    detach: () => { if (st.on) finish("detach", true); },
    on: () => st.on,
  };
}

function captureRec(o, cfg) {
  const st = { on: true, reason: null, mr: null };
  const stopRec = () => { try { if (st.mr && st.mr.state === "recording") st.mr.stop(); else if (!st.mr) { st.on = false; o.onEnd?.({ reason: st.reason }); } } catch { /* ignore */ } };
  const ctl = {
    sendNow: () => { if (st.on && !st.reason) { st.reason = "space_send"; stopRec(); } },
    cancel: () => { if (st.on && !st.reason) { st.reason = "cancel"; stopRec(); } },
    detach: () => { if (st.on && !st.reason) { st.reason = "detach"; stopRec(); } },
    on: () => st.on,
  };
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then((stream) => {
    if (st.reason === "cancel" || st.reason === "detach") { stream.getTracks().forEach((t) => t.stop()); st.on = false; o.onEnd?.({ reason: st.reason }); return; }
    const chunks = [];
    const mr = new MediaRecorder(stream);
    st.mr = mr;
    let ctx = null, raf = 0, spoke = false, quietSince = 0;
    const began = Date.now();
    mr.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    mr.onstop = () => {
      if (raf) cancelAnimationFrame(raf);
      try { ctx?.close(); } catch { /* ignore */ }
      stream.getTracks().forEach((t) => t.stop());
      st.on = false;
      if (st.reason === "cancel" || st.reason === "detach") { o.onEnd?.({ reason: st.reason }); return; }
      if (!spoke || !chunks.length) { o.onNoSpeech?.({ reason: st.reason || "no_speech" }); o.onEnd?.({ reason: "no_speech" }); return; }
      const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
      o.onInterim?.("…");
      const lang = String(o.lang || cfg.defaultLocale).slice(0, 2);
      fetch(`${o.transcribeUrl || "/api/lyra/transcribe"}?lang=${encodeURIComponent(lang)}`, { method: "POST", headers: { "Content-Type": (blob.type || "audio/webm").split(";")[0] }, body: blob })
        .then((r) => r.json())
        .then((d) => {
          const text = d?.success && String(d.text || "").trim();
          if (text) o.onFinal?.(text, { reason: st.reason || "end_of_speech", lowConfidence: false, confidence: null });
          else o.onError?.("stt");
          o.onEnd?.({ reason: st.reason || "end" });
        })
        .catch(() => { o.onError?.("network"); o.onEnd?.({ reason: "error" }); });
    };
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      const an = ctx.createAnalyser();
      an.fftSize = 1024;
      ctx.createMediaStreamSource(stream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const tick = () => {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
        const n = Date.now();
        if (peak > 14) { spoke = true; quietSince = 0; } else if (!quietSince) quietSince = n;
        if (!st.reason && o.autoSend !== false && spoke && quietSince && n - quietSince > cfg.endOfSpeechMs) st.reason = "end_of_speech";
        if (!st.reason && !spoke && n - began > (o.noSpeechMs || cfg.noSpeechMs)) st.reason = "no_speech";
        if (!st.reason && n - began > cfg.maxUtteranceMs) st.reason = "max_utterance";
        if (st.reason) { if (mr.state === "recording") mr.stop(); return; }
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch {
      spoke = true;
      setTimeout(() => { if (mr.state === "recording") { st.reason ||= "max_utterance"; mr.stop(); } }, Math.min(cfg.maxUtteranceMs, 20000));
    }
    mr.start();
    o.onStart?.();
  }).catch((err) => {
    st.on = false;
    const code = err && (err.name === "NotFoundError" || err.name === "OverconstrainedError") ? "no_device" : "denied";
    o.onError?.(code);
    o.onEnd?.({ reason: "error", error: code });
  });
  return ctl;
}

export const VOICE_ERRORS = Object.freeze({
  denied: "Microphone blocked — allow it in the browser's address bar. You can keep typing meanwhile.",
  no_device: "No microphone found — you can keep typing.",
  stt: "I couldn't hear that clearly — try again or type it.",
  network: "Couldn't reach the speech service — your words are in the box to edit or send.",
  unsupported: "This browser can't take voice input — you can keep typing.",
  start: "The microphone could not start — try again.",
});
