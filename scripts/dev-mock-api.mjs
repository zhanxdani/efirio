// A stand-in for Supabase + the Edge Functions, so the client can be run and looked at without keys,
// Docker or paid services (SERVICES_MODE=mock for the whole app). Node only, no dependencies.
//   node scripts/dev-mock-api.mjs            -> http://localhost:54321
//   MOCK_CAP0=1 node scripts/dev-mock-api.mjs   -> every chat turn answers cap_reached (the «Перерыв» screen)
//   POST /dev/cap0?on=1|0                    -> switch that at runtime
//   MOCK_AUTO_APPROVE=0                      -> login stays pending until POST /dev/approve
import http from "node:http";

const PORT = Number(process.env.PORT ?? 54321);
let CAP0 = process.env.MOCK_CAP0 === "1";
let approved = process.env.MOCK_AUTO_APPROVE === "0" ? false : null; // null: approve after 3 polls
let polls = 0;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const USER = { id: "00000000-0000-0000-0000-0000000000aa", aud: "authenticated", role: "authenticated", email: "tg_1@users.invalid", app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
const token = () => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: USER.id, role: "authenticated", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.mock`;
const session = () => ({ access_token: token(), refresh_token: "mock-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user: USER });

const profile = { id: USER.id, display_name: "Айгерим", first_name: "Айгерим", assistant_name: "Эфи", accent: "lime", tone: "friendly", timezone: "Asia/Bishkek" };
const messages = [];
let seq = 0;

const RULES = [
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

  if (path === "/functions/v1/voice-turn" && req.method === "POST") {
    // multipart: pick the text field out of the raw body (enough for a mock)
    const raw = (await readBody(req)).toString();
    const text = /name="text"\r\n\r\n([\s\S]*?)\r\n--/.exec(raw)?.[1] ?? "";
    res.writeHead(200, { ...cors, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    await sleep(500);
    if (CAP0) { sse(res, "error", { code: "cap_reached", until: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString().slice(0, 10) }); return res.end(); }
    const rule = RULES.find(([re]) => re.test(text));
    const reply = rule ? rule[2] : "Я на связи. Скажи, что показать: рацион, темы на сегодня или сценарии.";
    if (rule) sse(res, "scene", { scene: rule[1], data: {} });
    for (const [i, s] of reply.split(/(?<=[.?!])\s+/).entries()) { await sleep(300); sse(res, "say", { id: null, seq: i, text: s }); }
    messages.push({ id: ++seq, role: "user", text, created_at: new Date().toISOString() });
    messages.push({ id: ++seq, role: "assistant", text: reply, created_at: new Date().toISOString() });
    sse(res, "done", { message_id: seq, timings: { llm_first_ms: 300, total_ms: 800 }, voice_seconds_left: 360 });
    return res.end();
  }
  send(res, 404, { error: { code: "not_found", message: path } });
}).listen(PORT, () => console.log(`mock API on http://localhost:${PORT} (cap0=${CAP0})`));
