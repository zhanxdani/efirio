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
//   POST /dev/shoot-left?s=0                 -> seconds of studio reading left today (0 -> limit_shoot)
// Laptop studio: mode=shoot with pos aligns the heard phrase with the script (as voice-turn does) and answers
// `position`, otherwise a command; multipart app-actions frame_check answers the mock checker's «Проверь кадр».
//   GET  /dev/turns                          -> what each turn carried (audio seconds, frame bytes, transcript)
// Ration (stage 2): the norm and «сколько можно» come from the server's own supabase/functions/_shared/ration.ts
// (loaded with Node's type stripping), so the numbers here are the server's numbers.
//   POST /dev/ration?preset=chips             -> a filled profile and food so that 25 kcal are left (the reference)
//   POST /dev/ration?preset=empty             -> no profile, no food
import http from "node:http";
import { randomUUID } from "node:crypto";

const R = await import(new URL("../supabase/functions/_shared/ration.ts", import.meta.url).href);

// Stage 3: the same mock writer and teleprompter commands as the Deno functions (content.ts and shoot.ts).
const W = await import(new URL("../supabase/functions/_shared/content.ts", import.meta.url).href);
const SH = await import(new URL("../supabase/functions/_shared/shoot.ts", import.meta.url).href);
const SW = await import(new URL("../supabase/functions/_shared/script-words.ts", import.meta.url).href);
const FC = await import(new URL("../supabase/functions/_shared/frame-check.ts", import.meta.url).href);
// Stage 4: the same fixtures as SERVICES_MODE=mock (research.ts): three test accounts, a missing and a closed one.
const RS = await import(new URL("../supabase/functions/_shared/research.ts", import.meta.url).href);
// Pocket Efi: the same mock place look and food guess as SERVICES_MODE=mock, and the voices' preview line.
const PC = await import(new URL("../supabase/functions/_shared/place-check.ts", import.meta.url).href);
const FP = await import(new URL("../supabase/functions/_shared/food-photo.ts", import.meta.url).href);
const VO = await import(new URL("../supabase/functions/_shared/voices.ts", import.meta.url).href);

const PORT = Number(process.env.PORT ?? 54321);
let CAP0 = process.env.MOCK_CAP0 === "1";
let approved = process.env.MOCK_AUTO_APPROVE === "0" ? false : null; // null: approve after 3 polls
let polls = 0;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const USER = { id: "00000000-0000-0000-0000-0000000000aa", aud: "authenticated", role: "authenticated", email: "tg_1@users.invalid", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const token = () => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 2 * 86400 })}.mock`;
const session = () => ({ access_token: token(), refresh_token: "mock-refresh", token_type: "bearer", expires_in: 2 * 86400, expires_at: Math.floor(Date.now() / 1000) + 2 * 86400, user: USER });

const profile = { id: USER.id, display_name: "Айгерим", first_name: "Айгерим", assistant_name: "Эфи", accent: "fuchsia", tone: "friendly", timezone: "Asia/Bishkek", voice_key: "v1", walkie_mode: false };
let transcriptNext = process.env.MOCK_TRANSCRIPT ?? "что у меня в руках";
let voiceLeft = 360;
const SHOOT_SECONDS = 1200; // settings.daily_shoot_seconds (migration 0018)
let shootLeft = SHOOT_SECONDS;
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

// --- ration state (one mock user) ----------------------------------------------------------------
const EMPTY_NUTRITION = { sex: null, birth_year: null, height_cm: null, weight_kg: null, activity: null, goal_weight_kg: null, goal_date: null, daily_kcal: null, coaching: true };
let nutrition = null;
let food = [];
let weights = [];
const today = () => R.localDay(new Date(), profile.timezone);

function saveNutrition(patch, coaching) {
  const day = today();
  const next = { ...(nutrition ?? EMPTY_NUTRITION), ...patch };
  if (coaching !== undefined) next.coaching = coaching;
  const minor = R.isMinor(next, day);
  if (minor) next.coaching = false;
  const norm = R.computeNorm(next, day);
  next.daily_kcal = norm.ok ? norm.daily_kcal : null;
  nutrition = next;
  if (patch.weight_kg != null) saveWeight(patch.weight_kg, false);
  return { norm, minor };
}
function saveWeight(kg, recompute = true) {
  const day = today();
  weights = weights.filter((w) => w.day !== day).concat({ day, kg }).sort((a, b) => a.day.localeCompare(b.day));
  if (recompute) saveNutrition({ weight_kg: kg });
}
function addFood(name, kcal, source = "voice") {
  food.push({ id: ++seq, day: today(), name, qty: null, unit: null, kcal, source, deleted_at: null, created_at: new Date().toISOString() });
}
const liveFood = () => food.filter((f) => f.day === today() && !f.deleted_at);
function rationView() {
  const n = nutrition ?? EMPTY_NUTRITION;
  const entries = liveFood().map(({ id, name, qty, unit, kcal }) => ({ id, name, qty, unit, kcal }));
  const eaten = entries.reduce((s, e) => s + e.kcal, 0);
  const complete = R.missingFields(n).length === 0;
  const daily = n.coaching && complete ? n.daily_kcal : null;
  const since = R.addDays(today(), -29);
  const series = weights.filter((w) => w.day >= since);
  const last = series[series.length - 1] ?? null;
  return {
    day: today(), coaching: n.coaching, complete, daily_kcal: daily, eaten, remaining: daily === null ? null : daily - eaten, entries,
    goal: n.coaching && n.goal_weight_kg !== null ? { goal_weight_kg: n.goal_weight_kg, goal_date: n.goal_date, weight_kg: n.weight_kg } : null,
    weight: { last: last?.kg ?? n.weight_kg, last_day: last?.day ?? null, series },
  };
}
function rationPreset(name) {
  nutrition = null; food = []; weights = [];
  // a complete profile and no food yet (pocket Efi: the meal task)
  if (name === "profile") saveNutrition({ sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 68.4, activity: "light", goal_weight_kg: 66.4, goal_date: R.addDays(today(), 60) });
  if (name === "chips") {
    const back = (d) => R.addDays(today(), -d);
    weights = [[29, 70.2], [24, 69.9], [18, 69.6], [12, 69.3], [6, 68.9], [0, 68.4]].map(([d, kg]) => ({ day: back(d), kg }));
    saveNutrition({ sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 68.4, activity: "light", goal_weight_kg: 66.4, goal_date: R.addDays(today(), 29) });
    const items = [["Овсянка с бананом", 320], ["Плов", 650], ["Чай с мёдом", 45], ["Салат с курицей", 180]];
    for (const [n, k] of items) addFood(n, k);
    addFood("Курица с рисом", nutrition.daily_kcal - 25 - items.reduce((s, [, k]) => s + k, 0));
  }
}
// §10.3, the same idea as supabase/functions/_shared/safety.ts (shortened for the stand)
// --- content (stage 3): topics, scripts, jobs, places, Telegram -----------------------------------
//   MOCK_JOB_MS=1500                         -> how long a background job "writes"
//   POST /dev/content?preset=today|empty     -> three topics with scripts and three stories at once, or nothing
//   GET  /dev/telegram                       -> what the bot would have sent
const JOB_MS = Number(process.env.MOCK_JOB_MS ?? 1500);
const writer = W.createMockWriter();
const wprofile = () => ({ niche: profile.niche ?? null, blog_tone: profile.blog_tone ?? null, display_name: profile.display_name, tone: profile.tone });
let topics = [];
let scripts = [];
let jobs = [];
let locations = [];
// Pocket Efi: the day's three stories (with the topics) and the idea bank
let stories = [];
let ideas = [];
const photos = new Map();
const tgSent = [];
const jobEvents = [];
let cseq = 100;
const card = (x) => ({ id: x.id, title: x.title, status: x.status, duration_sec: x.duration_sec, topic_id: x.topic_id });
const full = (x) => ({ id: x.id, title: x.title, hook: x.hook, beats: x.beats, cta: x.cta, duration_sec: x.duration_sec, status: x.status });
const pending = () => jobs.filter((j) => j.state === "queued" || j.state === "running");
function todayView() {
  const d = today();
  const all0 = topics.filter((t) => t.day === d).sort((a, b) => a.color.localeCompare(b.color));
  // as on the server: the research topics of the day win over the niche ones
  const ts = all0.filter((t) => t.source === "research").length >= 3 ? all0.filter((t) => t.source === "research") : all0.filter((t) => t.source !== "research");
  const ss = scripts.filter((x) => x.day === d && x.status !== "archived");
  const rows = ts.map((t) => ({ id: t.id, title: t.title, why: t.why, color: t.color, source: t.source, script: ss.find((x) => x.topic_id === t.id) ? card(ss.find((x) => x.topic_id === t.id)) : null }));
  const extra = ss.filter((x) => x.topic_id === null).map(card);
  const all = [...rows.map((r) => r.script).filter(Boolean), ...extra];
  const jl = pending().map((j) => ({ id: j.id, kind: j.kind, state: j.state }));
  return { day: d, topics: rows, extra, writing: jl.length, jobs: jl, shot: all.filter((c) => c.status === "shot").length, total: all.length };
}
function scriptsView() {
  const ss = scripts.filter((x) => x.status !== "archived").sort((a, b) => b.id - a.id).slice(0, 20);
  return { scripts: ss.map(card), ready: ss.filter((x) => x.status === "ready" || x.status === "sent").length, writing: pending().filter((j) => j.kind !== "topics").length, jobs: pending().map((j) => ({ id: j.id, kind: j.kind, state: j.state })) };
}
function addScript(body, topicId) {
  const now = new Date().toISOString();
  const x = { ...body, id: ++cseq, topic_id: topicId, day: today(), revision: 1, history: [], status: "ready", created_at: now, updated_at: now };
  scripts.push(x);
  return x;
}
async function runJob(j) {
  j.state = "running";
  if (j.kind === "topics") {
    const r = await writer.topics(wprofile(), today(), []);
    const ids = [];
    r.value.topics.forEach((t, i) => {
      const topic = { id: ++cseq, day: today(), title: t.title, why: t.why, color: ["a", "b", "c"][i], source: "niche" };
      topics.push(topic);
      ids.push(addScript(t.script, topic.id).id);
    });
    Object.assign(j, { state: "done", result: { script_ids: ids } });
  } else if (j.kind === "script") {
    const r = await writer.script(wprofile(), String(j.payload.brief ?? ""));
    const x = addScript(r.value, null);
    Object.assign(j, { state: "done", result: { script_id: x.id, title: x.title } });
  } else {
    const x = scripts.find((y) => y.id === j.payload.script_id);
    const r = await writer.revise(wprofile(), full(x), String(j.payload.instruction ?? ""));
    x.history = [full(x), ...x.history].slice(0, 5);
    Object.assign(x, r.value, { revision: x.revision + 1 });
    Object.assign(j, { state: "done", result: { script_id: x.id, title: x.title } });
  }
}
function startJob(kind, payload) {
  const j = { id: ++cseq, kind, payload, state: "queued", result: null, error: null, created_at: new Date().toISOString() };
  jobs.push(j);
  setTimeout(() => void runJob(j), JOB_MS);
  return j;
}
function ensureTopics() {
  if (topics.some((t) => t.day === today()) || pending().some((j) => j.kind === "topics")) return null;
  return startJob("topics", { day: today() });
}
const scriptText = (x) => `${x.title}\n\nХук: ${x.hook}\n\n${x.beats.map((b, i) => `${i + 1}. ${b.label}: ${b.text}`).join("\n")}\n\nПризыв: ${x.cta}\n≈ ${x.duration_sec} сек`;
function sendScripts(ids) {
  const list = ids.length ? scripts.filter((x) => ids.includes(x.id)) : scripts.filter((x) => x.day === today() && x.status !== "archived");
  for (const x of list) {
    tgSent.push({ chat: 1, text: scriptText(x) });
    if (x.status === "ready") x.status = "sent";
  }
  return list.length;
}
function jobDoneLine(j) {
  if (j.state === "failed") return "Не получилось дописать сценарий. Попробуй ещё раз чуть позже.";
  if (j.kind === "topics") return "Темы на сегодня готовы, к каждой есть сценарий.";
  const title = j.result?.title ? `«${j.result.title}» ` : "";
  return j.kind === "revise" ? `Поправила сценарий ${title}— посмотри.` : `Сценарий ${title}готов.`;
}
function locationCards(picks) {
  const sign = (l) => (l.photo_path ? `http://localhost:${PORT}/storage/v1/object/sign/locations/${l.photo_path}?token=mock` : null);
  const chosen = picks ? picks.map((p) => ({ l: locations.find((x) => x.id === p.id), reason: p.reason })).filter((x) => x.l) : locations.map((l) => ({ l }));
  return chosen.map(({ l, reason }) => ({ id: l.id, name: l.name, note: l.note, photo_url: sign(l), ...(reason ? { reason } : {}) }));
}
function saveLocation(name, frame) {
  const l = { id: ++cseq, name, note: null, photo_path: null, created_at: new Date().toISOString() };
  l.photo_path = `${USER.id}/${l.id}.jpg`;
  photos.set(l.photo_path, frame);
  locations.push(l);
  return l;
}
// --- research (stage 4) ------------------------------------------------------------------------------------
//   POST /dev/research?preset=done|empty     -> three competitors and a finished first run at once, or nothing
const RUN_MS = Number(process.env.MOCK_RUN_MS ?? 700);
// F-54: what the assistant remembered (settings: the list and «forget»).
let facts = [
  { id: 1, text: "Не ест глютен", created_at: "2026-11-20T08:00:00Z" },
  { id: 2, text: "Снимает по утрам у окна", created_at: "2026-11-21T08:00:00Z" },
];
// F-54a: night summaries of the last days (settings: «О чём говорили» and «forget»).
const dayBefore = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
let summaries = [
  { id: 1, day: dayBefore(1), text: "Блогер придумала сторис про утро с малышом и сняла первую сцену у окна." },
  { id: 2, day: dayBefore(2), text: "Говорили о том, как успевать снимать, пока малыш спит. Блогер устала, но настроение хорошее." },
];
let competitors = [];
let videos = [];
let runs = [];
const collector = RS.createMockCollector();
const analyzer = RS.createMockAnalyzer();
const OPEN_RUN = ["queued", "collecting", "transcribing", "analyzing"];
const latestRun = () => runs.at(-1) ?? null;

async function finishRun(run) {
  const usernames = competitors.filter((c) => c.status === "active").map((c) => c.username);
  const { runId } = await collector.start({ usernames, perAccount: RS.perAccount(usernames.length, RS.FIRST_TOTAL), newerThan: new Date(Date.now() - RS.FIRST_DAYS * 86_400_000).toISOString() });
  const res = await collector.result(runId, usernames);
  for (const c of competitors) {
    if (res.missing.includes(c.username)) c.status = "not_found";
    else if (res.private.includes(c.username)) c.status = "private";
    else if (usernames.includes(c.username)) c.last_collected_at = new Date().toISOString();
  }
  for (const r of res.reels) {
    if (videos.some((v) => v.external_id === r.external_id)) continue;
    const { video_url: _media, ...row } = r;
    videos.push({ ...row, id: ++cseq, platform: "instagram", transcript: null });
  }
  videos.sort((a, b) => (a.posted_at ?? "").localeCompare(b.posted_at ?? ""));
  const mine = videos.filter((v) => usernames.includes(v.username));
  const strong = RS.strongReels(mine);
  const chosen = mine.filter((v) => strong.has(v.id)).sort((a, b) => b.views - a.views).slice(0, RS.STRONG_FIRST);
  if (!chosen.length) return Object.assign(run, { state: "done", finished_at: new Date().toISOString() });
  for (const step of ["transcribing", "analyzing"]) {
    run.state = step;
    await sleep(RUN_MS);
  }
  const { batchId } = await analyzer.submit({ profile: wprofile(), day: today(), strong: chosen.map((v) => ({ ...v, transcript: null })), total: mine.length, accounts: usernames, ideas: [] });
  const r = await analyzer.result(batchId, chosen.map((v) => v.id));
  r.value.topics.forEach((t, i) => {
    const topic = { id: ++cseq, day: today(), title: t.title, why: t.why, color: ["a", "b", "c"][i], source: "research", evidence_video_ids: t.evidence };
    topics.push(topic);
    addScript(t.script, topic.id);
  });
  Object.assign(run, { state: "done", finished_at: new Date().toISOString() });
}

function startRun(wait = true) {
  if (!competitors.some((c) => c.status === "active")) return { error: "no_competitors" };
  if (OPEN_RUN.includes(latestRun()?.state)) return { error: "running" };
  const run = { id: ++cseq, kind: runs.length ? "manual" : "first", state: "collecting", started_at: new Date().toISOString(), finished_at: null, error: null };
  runs.push(run);
  const go = async () => {
    if (wait) await sleep(RUN_MS);
    await finishRun(run);
  };
  return { run, done: go() };
}

function researchView() {
  const names = competitors.map((c) => c.username);
  const mine = videos.filter((v) => names.includes(v.username));
  const strong = RS.strongReels(mine);
  const research = topics.filter((t) => t.day === today() && t.source === "research").sort((a, b) => a.color.localeCompare(b.color));
  const topicOf = new Map();
  for (const t of research) for (const id of t.evidence_video_ids ?? []) if (!topicOf.has(id)) topicOf.set(id, t.color);
  const bars = mine.slice(-70).map((v) => ({ id: v.id, username: v.username, views: v.views ?? 0, likes: v.likes, comments: v.comments, posted_at: v.posted_at, url: v.url, caption: v.caption, strong: strong.has(v.id), topic: topicOf.get(v.id) ?? null }));
  const run = latestRun();
  return {
    competitors: competitors.map((c) => ({ username: c.username, status: c.status })),
    run: run ? { state: run.state, kind: run.kind, started_at: run.started_at, finished_at: run.finished_at, error: run.error } : null,
    count: bars.length,
    strong: bars.filter((b) => b.strong).length,
    bars,
    topics: research.map((t) => ({ id: t.id, title: t.title, why: t.why, color: t.color, evidence: t.evidence_video_ids ?? [] })),
  };
}

function addCompetitor(raw) {
  const m = String(raw ?? "").trim().toLowerCase().match(/^@?([a-z0-9._]{1,30})$/);
  if (!m) return { status: 400, body: { code: "23514", message: "new row violates check constraint \"competitors_username_check\"" } };
  if (competitors.some((c) => c.username === m[1])) return { status: 409, body: { code: "23505", message: "duplicate key value" } };
  if (competitors.length >= 10) return { status: 400, body: { code: "23514", message: "limit reached: competitors allows at most 10 rows per user" } };
  const c = { id: ++cseq, platform: "instagram", username: m[1], status: "active", last_collected_at: null, created_at: new Date().toISOString() };
  competitors.push(c);
  return { status: 201, body: c };
}

/** PostgREST filters the client sends: col=eq.v, col=neq.v, col=in.(a,b). */
function where(url, rows) {
  let out = rows;
  for (const [k, v] of url.searchParams) {
    if (["select", "order", "limit", "offset"].includes(k)) continue;
    const m = /^(eq|neq|in)\.(.*)$/.exec(v);
    if (!m) continue;
    const [, op, raw] = m;
    if (op === "eq") out = out.filter((r) => String(r[k]) === raw);
    if (op === "neq") out = out.filter((r) => String(r[k]) !== raw);
    if (op === "in") { const set = raw.replace(/^\(|\)$/g, "").split(","); out = out.filter((r) => set.includes(String(r[k]))); }
  }
  const limit = Number(url.searchParams.get("limit") ?? 0);
  return limit ? out.slice(0, limit) : out;
}
const withUser = (rows) => rows.map((r) => ({ ...r, user_id: USER.id }));

/** Phrase-less turns (§9.3): session_start (warm-up) and job_done (§7.5), as in voice-turn. */
function turnEvent(res, ev) {
  res.writeHead(200, { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
  if (ev.event === "job_done") {
    const j = jobs.find((x) => x.id === ev.job_id);
    if (!j || (j.state !== "done" && j.state !== "failed")) { sse(res, "error", { code: "not_ready" }); return res.end(); }
    if (j.state === "done") sse(res, "scene", j.kind === "topics" ? { scene: "today", data: { today: todayView() } } : { scene: "scripts", data: { scripts: scriptsView() } });
    const line = jobDoneLine(j);
    let id = null;
    if (ev.voice) { id = randomUUID(); ttsQueue.set(id, line); }
    sse(res, "say", { id, seq: 0, text: line });
    messages.push({ id: ++seq, role: "assistant", text: line, created_at: new Date().toISOString() });
    jobEvents.push({ job_id: j.id, voice: !!ev.voice });
  }
  sse(res, "done", { message_id: null, timings: {}, voice_seconds_left: Math.round(voiceLeft) });
  return res.end();
}

const RISK = /булими|анорекс|рпп|рвот|беремен|мне 1[0-7]\b|кружит|обморок|диабет|болезн/i;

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
const VOICES = [{ key: "v1", label: "Talia" }, { key: "v2", label: "Jade" }, { key: "v3", label: "Elara" }];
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
  if (path === "/rest/v1/topics") return send(res, 200, where(url, withUser(topics)).sort((a, b) => a.color.localeCompare(b.color)));
  if (path === "/rest/v1/scripts" && req.method === "PATCH") {
    const patch = JSON.parse((await readBody(req)).toString() || "{}");
    for (const x of where(url, withUser(scripts))) Object.assign(scripts.find((y) => y.id === x.id), { status: patch.status });
    return send(res, 204);
  }
  if (path === "/rest/v1/scripts") {
    const rows = where(url, withUser(scripts)).sort((a, b) => (url.searchParams.get("order")?.includes("created_at") ? b.id - a.id : a.id - b.id));
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    return send(res, 200, single ? rows[0] ?? null : rows);
  }
  if (path === "/rest/v1/jobs") return send(res, 200, where(url, withUser(jobs)));
  if (path === "/rest/v1/stories" && req.method === "PATCH") {
    const patch = JSON.parse((await readBody(req)).toString() || "{}");
    for (const x of where(url, withUser(stories))) if (patch.status === "shot") stories.find((y) => y.id === x.id).status = "shot";
    return send(res, 204);
  }
  if (path === "/rest/v1/stories") return send(res, 200, where(url, withUser(stories)).sort((a, b) => a.n - b.n));
  if (path === "/rest/v1/ideas" && req.method === "DELETE") {
    const gone = new Set(where(url, withUser(ideas)).map((i) => i.id));
    ideas = ideas.filter((i) => !gone.has(i.id));
    return send(res, 204);
  }
  if (path === "/rest/v1/ideas") return send(res, 200, where(url, withUser(ideas)).sort((a, b) => b.created_at.localeCompare(a.created_at)));
  if (path === "/rest/v1/rpc/touch_seen") { await readBody(req); return send(res, 204); }
  if (path === "/rest/v1/memory_facts" && req.method === "DELETE") {
    const gone = new Set(where(url, withUser(facts)).map((f) => f.id));
    facts = facts.filter((f) => !gone.has(f.id));
    return send(res, 204);
  }
  if (path === "/rest/v1/memory_facts") return send(res, 200, where(url, withUser(facts)));
  if (path === "/rest/v1/day_summaries" && req.method === "DELETE") {
    const gone = new Set(where(url, withUser(summaries)).map((d) => d.id));
    summaries = summaries.filter((d) => !gone.has(d.id));
    return send(res, 204);
  }
  if (path === "/rest/v1/day_summaries") return send(res, 200, where(url, withUser(summaries)).sort((x, y) => y.day.localeCompare(x.day)));
  if (path === "/rest/v1/competitors" && req.method === "POST") {
    const row = JSON.parse((await readBody(req)).toString() || "{}");
    const r = addCompetitor(Array.isArray(row) ? row[0]?.username : row.username);
    return send(res, r.status, r.status === 201 ? undefined : r.body);
  }
  if (path === "/rest/v1/competitors" && req.method === "DELETE") {
    const gone = new Set(where(url, withUser(competitors)).map((c) => c.id));
    competitors = competitors.filter((c) => !gone.has(c.id));
    return send(res, 204);
  }
  if (path === "/rest/v1/competitors") return send(res, 200, where(url, withUser(competitors)));
  if (path === "/rest/v1/research_runs") {
    const rows = withUser(runs).slice().reverse();
    const limit = Number(url.searchParams.get("limit") ?? 0);
    return send(res, 200, limit ? rows.slice(0, limit) : rows);
  }
  if (path === "/rest/v1/videos") return send(res, 200, where(url, videos));
  if (path === "/rest/v1/locations") return send(res, 200, where(url, withUser(locations)));
  if (path === "/storage/v1/object/sign/locations" && req.method === "POST") {
    const { paths = [] } = JSON.parse((await readBody(req)).toString() || "{}");
    return send(res, 200, paths.map((p) => ({ path: p, signedURL: `/object/sign/locations/${p}?token=mock`, error: null })));
  }
  if (path.startsWith("/storage/v1/object/sign/locations/")) {
    const img = photos.get(path.slice("/storage/v1/object/sign/locations/".length));
    if (!img) return send(res, 404, { error: "not found" });
    res.writeHead(200, { ...cors, "Content-Type": "image/jpeg" });
    return res.end(img);
  }
  if (path === "/rest/v1/rpc/ration_today") {
    const v = rationView();
    return send(res, 200, { daily_kcal: v.daily_kcal, coaching: v.coaching, eaten: v.eaten, remaining: v.remaining, entries: v.entries });
  }
  if (path === "/rest/v1/nutrition_profiles") {
    const row = nutrition && (({ daily_kcal, ...r }) => r)(nutrition);
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    return send(res, 200, single ? row : row ? [row] : []);
  }
  if (path === "/rest/v1/weight_log") {
    const since = /gte\.(\d{4}-\d{2}-\d{2})/.exec(url.searchParams.get("day") ?? "")?.[1] ?? "0000";
    return send(res, 200, weights.filter((w) => w.day >= since));
  }
  if (path === "/rest/v1/food_log" && req.method === "GET") return send(res, 200, where(url, withUser(liveFood())).map((f) => ({ created_at: f.created_at })));
  if (path === "/rest/v1/food_log" && req.method === "PATCH") {
    const id = Number(/eq\.(\d+)/.exec(url.searchParams.get("id") ?? "")?.[1]);
    const f = food.find((x) => x.id === id && !x.deleted_at);
    if (f) f.deleted_at = new Date().toISOString();
    await readBody(req);
    return send(res, 204);
  }
  if (path === "/dev/ration") { rationPreset(url.searchParams.get("preset") ?? "empty"); return send(res, 200, rationView()); }
  if (path === "/functions/v1/app-actions" && req.method === "POST" && (req.headers["content-type"] ?? "").includes("multipart")) {
    const parts = multipart(await readBody(req), req.headers["content-type"]);
    const name = parts.name?.data.toString("utf8").trim();
    const frame = parts.frame?.data;
    const isJpeg = !!frame && frame[0] === 0xff && frame[1] === 0xd8;
    if (parts.action?.data.toString() === "place_check") {
      if (!isJpeg) return send(res, 400, { error: { code: "invalid", message: "frame" } });
      return send(res, 200, (await PC.createMockPlaceChecker().check()).value);
    }
    if (parts.action?.data.toString() === "food_photo") {
      // as app-actions: the dishes go through the same path as voice and hand entries, the answer has the ration
      if (!isJpeg) return send(res, 400, { error: { code: "invalid", message: "frame" } });
      const guess = (await FP.createMockFoodPhoto().guess(frame)).value;
      if (!guess.items.length) return send(res, 422, { error: { code: "not_food", message: "no food in the photo" } });
      const rows = FP.toFoodItems(guess).map((i) => {
        const f = { id: ++seq, day: today(), name: i.name, qty: i.qty ?? null, unit: i.unit ?? null, kcal: i.kcal, source: "camera", deleted_at: null, created_at: new Date().toISOString() };
        food.push(f);
        return { id: f.id, name: f.name, qty: f.qty, unit: f.unit, kcal: f.kcal };
      });
      return send(res, 200, { items: rows, ration: rationView(), soft: false });
    }
    if (parts.action?.data.toString() === "frame_check") {
      if (!frame || frame[0] !== 0xff || frame[1] !== 0xd8) return send(res, 400, { error: { code: "invalid", message: "frame" } });
      const r = await FC.createMockFrameChecker().check();
      return send(res, 200, { check: r.value });
    }
    if (parts.action?.data.toString() !== "location_save" || !name || !frame || frame[0] !== 0xff) return send(res, 400, { error: { code: "invalid", message: "bad location" } });
    const l = saveLocation(name, frame);
    return send(res, 200, { location: locationCards().find((c) => c.id === l.id), locations: locationCards() });
  }
  if (path === "/functions/v1/app-actions" && req.method === "POST") {
    const { action, payload = {} } = JSON.parse((await readBody(req)).toString() || "{}");
    if (action === "script_request") {
      if (typeof payload.brief !== "string" || payload.brief.trim().length < 3) return send(res, 400, { error: { code: "invalid", message: "brief" } });
      const j = startJob("script", { brief: payload.brief.trim() });
      return send(res, 200, { job: { id: j.id, kind: j.kind, state: j.state }, scripts: scriptsView() });
    }
    if (action === "script_revise") {
      if (!scripts.some((x) => x.id === payload.id)) return send(res, 404, { error: { code: "not_found", message: "no such script" } });
      const j = startJob("revise", { script_id: payload.id, instruction: String(payload.instruction ?? "") });
      return send(res, 200, { job: { id: j.id, kind: j.kind, state: j.state }, scripts: scriptsView() });
    }
    if (action === "topics_request") {
      const j = ensureTopics();
      return send(res, 200, { job: j ? { id: j.id, kind: j.kind, state: j.state } : null, today: todayView() });
    }
    if (action === "telegram_send") {
      const n = sendScripts(Array.isArray(payload.ids) ? payload.ids : []);
      return n ? send(res, 200, { sent: n }) : send(res, 409, { error: { code: "nothing_to_send", message: "nothing" } });
    }
    if (action === "voices") return send(res, 200, { voices: VOICES });
    if (action === "voice_preview") {
      if (!VOICES.some((v) => v.key === payload.voice_key)) return send(res, 400, { error: { code: "invalid", message: "unknown voice" } });
      const id = randomUUID();
      ttsQueue.set(id, VO.previewLine(profile.assistant_name));
      return send(res, 200, { tts_id: id });
    }
    if (action === "account_delete") {
      if (payload.confirm !== true) return send(res, 400, { error: { code: "invalid", message: "payload must be {confirm: true}" } });
      return send(res, 200, { deleted: true });
    }
    if (action === "research_run") {
      if (Object.keys(payload).length) return send(res, 400, { error: { code: "invalid", message: "no fields expected" } });
      const r = startRun();
      if (r.error) return send(res, 409, { error: { code: r.error, message: r.error } });
      return send(res, 200, { run: { id: r.run.id, kind: r.run.kind, state: r.run.state }, research: researchView() });
    }
    if (action === "nutrition_save") {
      const { coaching, ...patch } = payload;
      const r = saveNutrition(patch, coaching);
      const norm = r.norm.ok && nutrition.coaching
        ? { daily_kcal: r.norm.daily_kcal, unrealistic: r.norm.unrealistic, realistic_date: r.norm.realistic_date, needs_date: r.norm.needs_date }
        : null;
      return send(res, 200, { ration: rationView(), norm, minor: r.minor });
    }
    if (action === "food_add") {
      if (!payload.name || typeof payload.kcal !== "number" || payload.kcal < 0 || payload.kcal > 5000) return send(res, 400, { error: { code: "invalid", message: "bad item" } });
      if (payload.replace_id) { const f = food.find((x) => x.id === payload.replace_id); if (f) f.deleted_at = new Date().toISOString(); }
      addFood(payload.name, Math.round(payload.kcal), "manual");
      return send(res, 200, { ration: rationView() });
    }
    if (action === "weight_add") {
      if (typeof payload.kg !== "number" || payload.kg < 30 || payload.kg > 300) return send(res, 400, { error: { code: "invalid", message: "kg must be 30..300" } });
      saveWeight(Math.round(payload.kg * 10) / 10);
      return send(res, 200, { ration: rationView() });
    }
    return send(res, 400, { error: { code: "bad_action", message: "unknown action" } });
  }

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
  // F-4a: the Mini App's launch data. The mock does not check Telegram's signature: `user.id` 1 is the mock profile,
  // anyone else has no access yet.
  if (path === "/functions/v1/auth-telegram" && req.method === "POST") {
    const { init_data } = JSON.parse((await readBody(req)).toString() || "{}");
    if (typeof init_data !== "string" || !init_data) return send(res, 400, { error: { code: "bad_request", message: "init_data is required" } });
    let id = null;
    try { id = JSON.parse(new URLSearchParams(init_data).get("user") ?? "null")?.id ?? null; } catch { id = null; }
    if (id === null) return send(res, 401, { error: { code: "invalid_init_data", message: "bad launch data" } });
    if (id !== 1) return send(res, 403, { error: { code: "no_profile", message: "no profile" } });
    return send(res, 200, { session: session() });
  }
  if (path === "/dev/cap0") { CAP0 = url.searchParams.get("on") === "1"; return send(res, 200, { cap0: CAP0 }); }
  if (path === "/dev/approve") { approved = true; return send(res, 200, { ok: true }); }
  if (path === "/dev/transcript") { transcriptNext = url.searchParams.get("text") ?? ""; return send(res, 200, { transcript: transcriptNext }); }
  if (path === "/dev/voice-left") { voiceLeft = Number(url.searchParams.get("s") ?? 360); return send(res, 200, { voiceLeft }); }
  if (path === "/dev/shoot-left") { shootLeft = Number(url.searchParams.get("s") ?? SHOOT_SECONDS); return send(res, 200, { shootLeft }); }
  if (path === "/dev/turns") return send(res, 200, turns);
  if (path === "/dev/telegram") return send(res, 200, tgSent);
  if (path === "/dev/job-events") return send(res, 200, jobEvents);
  if (path === "/dev/content") {
    topics = []; scripts = []; jobs = []; stories = [];
    if (url.searchParams.get("preset") === "today") {
      const j = { id: ++cseq, kind: "topics", payload: { day: today() }, state: "queued", result: null, error: null, created_at: new Date().toISOString() };
      jobs.push(j);
      await runJob(j); // at once, without the background timer
      const lines = [["кухня, кружка в руке", "Доброе утро. Пока малыш спит, у меня десять минут."], ["стол у окна", "Вот что я успеваю за эти десять минут."], ["лицо крупно", "А как проходит ваше утро? Пишите в ответ."]];
      stories = lines.map(([show, text], i) => ({ id: ++cseq, day: today(), n: i + 1, show, text, status: "ready" }));
    }
    return send(res, 200, todayView());
  }
  if (path === "/dev/research") {
    competitors = []; videos = []; runs = []; topics = topics.filter((t) => t.source !== "research");
    if (url.searchParams.get("preset") === "done") {
      for (const a of RS.MOCK_ACCOUNTS) addCompetitor(a);
      await startRun(false).done;
    }
    return send(res, 200, researchView());
  }
  if (path === "/dev/reset") { competitors = []; videos = []; runs = []; turns.length = 0; messages.length = 0; ttsQueue.clear(); topics = []; scripts = []; jobs = []; locations = []; photos.clear(); tgSent.length = 0; jobEvents.length = 0; stories = []; ideas = []; Object.assign(profile, { tone: "friendly", assistant_name: "Эфи", voice_key: "v1", display_name: "Айгерим" }); voiceLeft = 360; shootLeft = SHOOT_SECONDS; profile.walkie_mode = false; transcriptNext = "что у меня в руках"; rationPreset("empty"); return send(res, 200, { ok: true }); }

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
    const body = JSON.parse((await readBody(req)).toString() || "{}");
    return turnEvent(res, typeof body.event === "object" && body.event ? body.event : { event: body.event });
  }
  if (path === "/functions/v1/voice-turn" && req.method === "POST") {
    const parts = multipart(await readBody(req), req.headers["content-type"]);
    if (parts.event) {
      let ev;
      try { ev = JSON.parse(parts.event.data.toString("utf8")); } catch { ev = { event: parts.event.data.toString("utf8") }; }
      return turnEvent(res, ev);
    }
    const audio = parts.audio?.data ?? null;
    const frame = parts.frame?.data ?? null;
    const idea = parts.idea?.data.toString() === "1";
    const hasFrame = !!frame && frame[0] === 0xff && frame[1] === 0xd8 && frame[2] === 0xff;
    let text = parts.text?.data.toString("utf8") ?? "";
    const seconds = audio ? wavSeconds(audio) : null;
    res.writeHead(200, { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    await sleep(audio ? 300 : 500);
    if (CAP0) { sse(res, "error", { code: "cap_reached", until: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 10) }); return res.end(); }
    if (audio) {
      if (seconds === null) { sse(res, "error", { code: "stt_failed" }); return res.end(); }
      const shooting = parts.mode?.data.toString() === "shoot";
      // studio reading counts toward its own 20 minutes, a conversation toward the voice minutes
      if (shooting ? shootLeft <= 0 : voiceLeft <= 0) { sse(res, "error", { code: shooting ? "limit_shoot" : "limit_voice" }); return res.end(); }
      if (shooting) shootLeft = Math.max(0, shootLeft - seconds);
      else voiceLeft = Math.max(0, voiceLeft - seconds);
      text = transcriptNext;
      if (shooting) {
        // F-43: Efi is silent. Reading first: a phrase of the script moves the studio prompter (as voice-turn's
        // alignPhrase); otherwise the commands. Nothing spoken, nothing stored.
        const sid = Number(parts.script_id?.data.toString());
        const posRaw = parts.pos?.data.toString();
        const pos = posRaw !== undefined && posRaw !== "" && Number.isInteger(Number(posRaw)) ? Number(posRaw) : null;
        const x = sid ? scripts.find((y) => y.id === sid) : null;
        const position = x && pos !== null ? SH.alignPhrase(SW.scriptWords(x).words.map(SW.normalizeWord), text, pos) : null;
        const cmd = position === null ? SH.matchCommand(text) : null;
        turns.push({ via: "voice", mode: "shoot", seconds, audioBytes: audio.length, frameBytes: 0, text, pos, position, command: cmd });
        if (position !== null) sse(res, "position", { word: position });
        if (cmd) sse(res, "command", { name: cmd });
        if (cmd === "shot" && x) x.status = "shot";
        sse(res, "done", { message_id: null, timings: {}, voice_seconds_left: Math.round(shootLeft) });
        return res.end();
      }
      if (!idea) sse(res, "transcript", { text });
    }
    turns.push({ via: audio ? "voice" : "text", seconds, audioBytes: audio?.length ?? 0, frameBytes: hasFrame ? frame.length : 0, text, ...(idea ? { idea: true } : {}) });
    if ([...text.trim()].length < 2) { sse(res, "error", { code: "empty" }); return res.end(); }
    if (idea) {
      // pocket Efi §6: the words go to the bank as said; no model, nothing spoken, not a conversation message
      const words = text.trim();
      const same = ideas.find((i) => i.text.toLowerCase() === words.toLowerCase());
      if (!same && ideas.length >= 100) { sse(res, "error", { code: "ideas_full" }); return res.end(); }
      const row = same ?? { id: ++cseq, text: words, used_topic_id: null, created_at: new Date().toISOString() };
      if (!same) ideas.push(row);
      sse(res, "idea", { id: row.id, text: row.text, duplicate: !!same });
      sse(res, "done", { message_id: null, timings: {}, voice_seconds_left: Math.round(voiceLeft) });
      return res.end();
    }
    let reply;
    let preface = null;
    if (RISK.test(text)) {
      // §10.3: neutral logging on the server before the model answers
      nutrition = { ...(nutrition ?? EMPTY_NUTRITION), coaching: false };
      reply = "Тут лучше обсудить с врачом. Считать норму не буду, могу просто записывать еду.";
    } else if (/сколько (?:мне )?можно/i.test(text)) {
      preface = "Сейчас посчитаю.";
      const v = rationView();
      let allowance;
      if (v.coaching && v.daily_kcal !== null) {
        allowance = R.allowance({ food: "Чипсы", unit: "piece", kcal_per_unit: 10, daily_kcal: v.daily_kcal, eaten: v.eaten, tone: profile.tone });
      }
      sse(res, "say", { id: audio ? (() => { const id = randomUUID(); ttsQueue.set(id, preface); return id; })() : null, seq: 0, text: preface });
      sse(res, "scene", { scene: "ration", data: allowance ? { ration: v, allowance } : { ration: v } });
      reply = !allowance ? "Сначала заполни профиль рациона, тогда посчитаю." : allowance.units > 0 ? `Можно ${allowance.units}, пересчёт на экране.` : "Сегодня уже нельзя. Лучше вода, чай или овощи.";
    } else if (/съел|выпил|запиши/i.test(text)) {
      addFood("Плов", 650);
      sse(res, "scene", { scene: "ration", data: { ration: rationView() } });
      reply = "Записала плов, около шестисот пятидесяти калорий.";
    } else if (/напиши (ещё|еще|новый)/i.test(text)) {
      preface = "Пишу.";
      sse(res, "say", { id: audio ? (() => { const id = randomUUID(); ttsQueue.set(id, preface); return id; })() : null, seq: 0, text: preface });
      startJob("script", { brief: text });
      sse(res, "scene", { scene: "scripts", data: { scripts: scriptsView() } });
      reply = "Пишу сценарий, будет примерно через полминуты.";
    } else if (/телеграм/i.test(text)) {
      const n = sendScripts([]);
      if (n) sse(res, "toast", { key: "telegram_sent", params: { n } });
      reply = n ? "Отправила в Телеграм." : "Отправлять пока нечего.";
    } else if (/начать съёмку|начинаем съёмку/i.test(text)) {
      const x = scripts.filter((y) => y.day === today() && y.status !== "shot").sort((a, b) => a.id - b.id)[0];
      if (x) { sse(res, "scene", { scene: "shoot", data: { script: full(x) } }); reply = "Суфлёр открыт, я молчу."; }
      else reply = "Сценария для съёмки нет: сначала открой темы на сегодня.";
    } else if (/подбери место|подобрать место/i.test(text)) {
      if (locations.length) { sse(res, "scene", { scene: "locations", data: { locations: locationCards(locations.slice(0, 3).map((l) => ({ id: l.id, reason: "светло и тихо" }))) } }); reply = "Вот места, которые подойдут."; }
      else reply = "Мест пока нет: включи камеру и скажи «запомни это место».";
    } else if (/запомни это место/i.test(text)) {
      if (hasFrame) { saveLocation("кухня у окна", frame); sse(res, "toast", { key: "location_saved", params: { name: "кухня у окна" } }); reply = "Запомнила это место."; }
      else reply = "Включи камеру, тогда запомню.";
    } else if (/добавь\s+(?:конкурента\s+)?@?[a-z0-9._]+/i.test(text)) {
      const name = text.match(/@?([a-z0-9._]{1,30})\s*$/i)?.[1] ?? "";
      const r = addCompetitor(name);
      sse(res, "scene", { scene: "research", data: { research: researchView() } });
      reply = r.status === 201 ? `Добавила @${name.toLowerCase()}. Запустить первый разбор?` : r.status === 409 ? "Этот аккаунт уже в списке." : "Не получилось добавить: проверь имя.";
    } else if (/запусти разбор|разбери конкурентов/i.test(text)) {
      const r = startRun();
      sse(res, "scene", { scene: "research", data: { research: researchView() } });
      reply = r.error === "no_competitors" ? "Сначала добавь хотя бы одного конкурента." : r.error === "running" ? "Разбор уже идёт." : "Разбор пошёл, это займёт несколько минут.";
    } else if (/залетает|что у конкурентов/i.test(text)) {
      const v = researchView();
      sse(res, "scene", { scene: "research", data: { research: v } });
      reply = v.topics.length ? `Разобрала ${v.count} роликов. Залетают три темы, сценарии готовы.` : "Разбора пока нет: добавь конкурентов и запусти разбор.";
    } else if (/что у нас на сегодня|темы на сегодня/i.test(text)) {
      preface = "Открываю.";
      sse(res, "say", { id: audio ? (() => { const id = randomUUID(); ttsQueue.set(id, preface); return id; })() : null, seq: 0, text: preface });
      const started = ensureTopics();
      sse(res, "scene", { scene: "today", data: { today: todayView() } });
      reply = started ? "Пишу три темы на сегодня, это около полуминуты." : "Вот три темы на сегодня, к каждой есть сценарий.";
    } else if (/покажи сценари/i.test(text)) {
      sse(res, "scene", { scene: "scripts", data: { scripts: scriptsView() } });
      reply = "Открыла сценарии.";
    } else if (/в руках|что это/i.test(text)) {
      if (hasFrame) { sse(res, "tag", { label: "пачка чипсов" }); reply = "Пачка чипсов. Хрустим после съёмки."; }
      else reply = "Включи камеру, и я посмотрю.";
    } else {
      const rule = RULES.find(([re]) => re.test(text));
      reply = rule ? rule[2] : "Я на связи. Скажи, что показать: рацион, темы на сегодня или сценарии.";
      const data = rule?.[1] === "ration" ? { ration: rationView() } : rule?.[1] === "today" ? { today: todayView() } : rule?.[1] === "scripts" ? { scripts: scriptsView() } : rule?.[1] === "research" ? { research: researchView() } : {};
      if (rule) sse(res, "scene", { scene: rule[1], data });
    }
    let spoken = 0;
    const offset = preface ? 1 : 0;
    for (const [j, s] of reply.split(/(?<=[.?!])\s+/).entries()) {
      const i = j + offset;
      await sleep(audio ? 150 : 300);
      let id = null;
      if (audio) { id = randomUUID(); ttsQueue.set(id, s); spoken += s.length; }
      sse(res, "say", { id, seq: i, text: s });
    }
    messages.push({ id: ++seq, role: "user", text, created_at: new Date().toISOString() });
    messages.push({ id: ++seq, role: "assistant", text: preface ? `${preface} ${reply}` : reply, created_at: new Date().toISOString() });
    if (audio) voiceLeft = Math.max(0, voiceLeft - spoken / 15);
    sse(res, "done", { message_id: seq, timings: { llm_first_ms: 300, total_ms: 800 }, voice_seconds_left: Math.round(voiceLeft) });
    return res.end();
  }
  send(res, 404, { error: { code: "not_found", message: path } });
}).listen(PORT, () => console.log(`mock API on http://localhost:${PORT} (cap0=${CAP0})`));
