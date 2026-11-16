// A stand-in for Supabase + the Edge Functions, so the client can be run and looked at without keys,
// Docker or paid services (SERVICES_MODE=mock for the whole app). Node only, no dependencies.
//   node scripts/dev-mock-api.mjs            -> http://localhost:54321
//   MOCK_CAP0=1 node scripts/dev-mock-api.mjs   -> every chat turn answers cap_reached (the «Перерыв» screen)
//   POST /dev/cap0?on=1|0                    -> switch that at runtime
//   MOCK_AUTO_APPROVE=0                      -> login stays pending until POST /dev/approve
// Voice (stage 1): a spoken turn (multipart `audio`, WAV) is "recognized" as DEV_TRANSCRIPT, sentences are queued
// for /functions/v1/tts, which answers with a short silent mp3. For tests:
//   POST /dev/transcript?text=...            -> what the mock recognizer hears next
//   POST /dev/voice-left?s=0                 -> seconds of voice left today (0 -> limit)
//   GET  /dev/turns                          -> what each turn carried (audio seconds, frame bytes, transcript)
import http from "node:http";
import { randomUUID } from "node:crypto";

const PORT = Number(process.env.PORT ?? 54321);
let CAP0 = process.env.MOCK_CAP0 === "1";
let approved = process.env.MOCK_AUTO_APPROVE === "0" ? false : null; // null: approve after 3 polls
let polls = 0;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const USER = { id: "00000000-0000-0000-0000-0000000000aa", aud: "authenticated", role: "authenticated", email: "tg_1@users.invalid", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const token = () => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.mock`;
const session = () => ({ access_token: token(), refresh_token: "mock-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: USER });

const profile = { id: USER.id, display_name: "Айгерим", first_name: "Айгерим", assistant_name: "Эфи", accent: "lime", tone: "friendly", timezone: "Asia/Bishkek", voice_key: "v1", walkie_mode: false };
let transcriptNext = process.env.MOCK_TRANSCRIPT ?? "что у меня в руках";
let voiceLeft = 360;
const ttsQueue = new Map();
const turns = [];

// Silent MPEG-1 Layer III frames (same as supabase/functions/_shared/speech.ts).
function silentMp3(frames) {
  const out = Buffer.alloc(417 * frames);
  for (let f = 0; f < frames; f++) out.set([0xff, 0xfb, 0x90, 0xc4], f * 417);
  return out;
}

function wavSeconds(b) {
  if (b.length < 44 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") return null;
  let pos = 12, rate = 0, ch = 1, bits = 16;
  while (pos + 8 <= b.length) {
    const id = b.toString("ascii", pos, pos + 4), size = b.readUInt32LE(pos + 4);
    if (id === "fmt ") { ch = b.readUInt16LE(pos + 10); rate = b.readUInt32LE(pos + 12); bits = b.readUInt16LE(pos + 22); }
    if (id === "data") return rate ? Math.min(size, b.length - pos - 8) / (rate * ch * bits / 8) : null;
    pos += 8 + size + (size % 2);
  }
  return null;
}

/** Minimal multipart/form-data reader: { name: { data: Buffer, filename } }. */
function multipart(body, type) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/.exec(type ?? "");
  const parts = {};
  if (!boundary) return parts;
  const sep = Buffer.from(`--${boundary[1] ?? boundary[2]}`);
  let at = body.indexOf(sep);
  while (at !== -1) {
    const next = body.indexOf(sep, at + sep.length);
    if (next === -1) break;
    const chunk = body.subarray(at + sep.length + 2, next - 2); // skip CRLF after boundary and before the next
    const headEnd = chunk.indexOf("\r\n\r\n");
    if (headEnd !== -1) {
      const head = chunk.subarray(0, headEnd).toString();
      const name = /name="([^"]+)"/.exec(head)?.[1];
      if (name) parts[name] = { data: chunk.subarray(headEnd + 4), filename: /filename="([^"]*)"/.exec(head)?.[1] ?? null };
    }
    at = next;
  }
  return parts;
}
const messages = [];
let seq = 0;

const RULES = [
  [/посмотри на меня|видишь меня|камер/i, "camera", "Вижу тебя."],
  [/рацион|калори/i, "ration", "Открыла рацион. Он пока пустой, заполни профиль."],
  [/сегодня|тем[ыа]/i, "today", "Открыла сцену на сегодня."],
  [/сценари/i, "scripts", "Открыла сценарии."],
  [/конкурент|разбор/i, "research", "Открыла разбор конкурентов."],
  [/настройк/i, "settings", "Открыла настройки."],
];

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, accept, prefer, range, accept-profile, content-profile, x-supabase-api-version",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};
const send = (res, status, body, extra = {}) => {
  res.writeHead(status, { ...cors, "Content-Type": "application/json", ...extra });
  res.end(body === undefined ? "" : JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => resolve(Buffer.concat(c))); });
const sse = (res, type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname;
  if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
  console.log(req.method, path + url.search.slice(0, 60));

  if (path === "/auth/v1/user") return send(res, 200, USER);
  if (path === "/auth/v1/token") return send(res, 200, session());
  if (path === "/auth/v1/logout") return send(res, 204);

  if (path === "/rest/v1/profiles") {
    if (req.method === "PATCH") {
      Object.assign(profile, JSON.parse((await readBody(req)).toString() || "{}"));
      return send(res, 204);
    }
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    return send(res, 200, single ? profile : [profile]);
  }
  if (path === "/rest/v1/messages") return send(res, 200, messages.slice(-50).reverse());

  if (path === "/functions/v1/auth-start" && req.method === "POST") {
    polls = 0;
    if (process.env.MOCK_AUTO_APPROVE !== "0") approved = null;
    return send(res, 200, {
      public_id: "mockpublicid0001", secret: "f".repeat(64), match_code: "47",
      tg_link: "https://t.me/efirio_bot?start=login_mockpublicid0001",
      expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
    });
  }
  if (path === "/functions/v1/auth-poll" && req.method === "POST") {
    polls++;
    const ok = approved === true || (approved === null && polls > 3);
    return send(res, 200, ok ? { status: "approved", session: session() } : { status: "pending" });
  }
  if (path === "/functions/v1/auth-exchange" && req.method === "POST") return send(res, 200, { session: session() });
  if (path === "/dev/cap0") { CAP0 = url.searchParams.get("on") === "1"; return send(res, 200, { cap0: CAP0 }); }
  if (path === "/dev/approve") { approved = true; return send(res, 200, { ok: true }); }
  if (path === "/dev/transcript") { transcriptNext = url.searchParams.get("text") ?? ""; return send(res, 200, { transcript: transcriptNext }); }
  if (path === "/dev/voice-left") { voiceLeft = Number(url.searchParams.get("s") ?? 360); return send(res, 200, { voiceLeft }); }
  if (path === "/dev/turns") return send(res, 200, turns);
  if (path === "/dev/reset") { turns.length = 0; ttsQueue.clear(); voiceLeft = 360; profile.walkie_mode = false; transcriptNext = "что у меня в руках"; return send(res, 200, { ok: true }); }

  if (path === "/functions/v1/tts" && req.method === "POST") {
    const { id, warm } = JSON.parse((await readBody(req)).toString() || "{}");
    if (warm) { res.writeHead(204, cors); return res.end(); }
    const text = ttsQueue.get(id);
    if (text === undefined) return send(res, 404, { error: { code: "not_found", message: "nothing queued" } });
    ttsQueue.delete(id);
    await sleep(150);
    res.writeHead(200, { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "no-store" });
    return res.end(silentMp3(Math.min(120, 12 + Math.ceil(text.length / 3))));
  }

  if (path === "/functions/v1/voice-turn" && req.method === "POST" && (req.headers["content-type"] ?? "").includes("application/json")) {
    await readBody(req); // {event: "session_start"}: the warm-up, a no-op done
    res.writeHead(200, { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    sse(res, "done", { message_id: null, timings: {}, voice_seconds_left: Math.round(voiceLeft) });
    return res.end();
  }
  if (path === "/functions/v1/voice-turn" && req.method === "POST") {
    const parts = multipart(await readBody(req), req.headers["content-type"]);
    const audio = parts.audio?.data ?? null;
    const frame = parts.frame?.data ?? null;
    const hasFrame = !!frame && frame[0] === 0xff && frame[1] === 0xd8 && frame[2] === 0xff;
    let text = parts.text?.data.toString("utf8") ?? "";
    const seconds = audio ? wavSeconds(audio) : null;
    res.writeHead(200, { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    await sleep(audio ? 300 : 500);
    if (CAP0) { sse(res, "error", { code: "cap_reached", until: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 10) }); return res.end(); }
    if (audio) {
      if (seconds === null) { sse(res, "error", { code: "stt_failed" }); return res.end(); }
      if (voiceLeft <= 0) { sse(res, "error", { code: "limit_voice" }); return res.end(); }
      voiceLeft = Math.max(0, voiceLeft - seconds);
      text = transcriptNext;
      sse(res, "transcript", { text });
    }
    turns.push({ via: audio ? "voice" : "text", seconds, audioBytes: audio?.length ?? 0, frameBytes: hasFrame ? frame.length : 0, text });
    if ([...text.trim()].length < 2) { sse(res, "error", { code: "empty" }); return res.end(); }
    let reply;
    if (/в руках|что это/i.test(text)) {
      if (hasFrame) { sse(res, "tag", { label: "пачка чипсов" }); reply = "Пачка чипсов. Хрустим после съёмки."; }
      else reply = "Включи камеру, и я посмотрю.";
    } else {
      const rule = RULES.find(([re]) => re.test(text));
      reply = rule ? rule[2] : "Я на связи. Скажи, что показать: рацион, темы на сегодня или сценарии.";
      if (rule) sse(res, "scene", { scene: rule[1], data: {} });
    }
    let spoken = 0;
    for (const [i, s] of reply.split(/(?<=[.?!])\s+/).entries()) {
      await sleep(audio ? 150 : 300);
      let id = null;
      if (audio) { id = randomUUID(); ttsQueue.set(id, s); spoken += s.length; }
      sse(res, "say", { id, seq: i, text: s });
    }
    messages.push({ id: ++seq, role: "user", text, created_at: new Date().toISOString() });
    messages.push({ id: ++seq, role: "assistant", text: reply, created_at: new Date().toISOString() });
    if (audio) voiceLeft = Math.max(0, voiceLeft - spoken / 15);
    sse(res, "done", { message_id: seq, timings: { llm_first_ms: 300, total_ms: 800 }, voice_seconds_left: Math.round(voiceLeft) });
    return res.end();
  }
  send(res, 404, { error: { code: "not_found", message: path } });
}).listen(PORT, () => console.log(`mock API on http://localhost:${PORT} (cap0=${CAP0})`));
