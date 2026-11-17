// Stage 3 live check (SPEC §15): «Что у нас на сегодня?», a new script, a revision, «Отправь в Телеграм» against the
// deployed functions with the real Haiku 5.5 and Opus 5.5. Costs money (~$0.4): only on the owner's request.
//   SUPABASE_URL=… SUPABASE_ANON_KEY=… deno run -A _eval/live-content.ts --yes
// Sign-in is the device login through the bot (the owner confirms the code). Writes docs/stages/stage-3-live.md.
import { localDay } from "../_shared/ration.ts";
import { deviceLogin, need } from "./smoke-live.ts";

interface Turn {
  says: string[];
  scenes: string[];
  toasts: string[];
  errors: string[];
  ms: number;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (import.meta.main) {
  if (!Deno.args.includes("--yes")) {
    console.error("This run calls Claude Haiku 5.5 and Opus 5.5 and costs money (~$0.4). Run with --yes only on the owner's request.");
    Deno.exit(1);
  }
  const base = need("SUPABASE_URL").replace(/\/$/, "");
  const anon = need("SUPABASE_ANON_KEY");
  const token = await deviceLogin(base, anon);
  const userId = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))).sub as string;
  const auth = { apikey: anon, Authorization: `Bearer ${token}` };
  const day = localDay(new Date(), "Asia/Bishkek");
  const lines: string[] = [];
  const log = (s: string) => {
    console.log(s);
    lines.push(s);
  };

  async function turn(body: Record<string, unknown>): Promise<Turn> {
    const t0 = performance.now();
    const res = await fetch(`${base}/functions/v1/voice-turn`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await res.text();
    const out: Turn = { says: [], scenes: [], toasts: [], errors: [], ms: 0 };
    for (const block of text.split("\n\n")) {
      const type = /^event: (.*)$/m.exec(block)?.[1];
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}") as Record<string, unknown>;
      if (type === "say") out.says.push(String(data.text));
      if (type === "scene") out.scenes.push(String(data.scene));
      if (type === "toast") out.toasts.push(`${data.key} ${JSON.stringify(data.params ?? {})}`);
      if (type === "error") out.errors.push(String(data.code));
    }
    out.ms = Math.round(performance.now() - t0);
    return out;
  }

  const rest = async <T>(path: string): Promise<T> => {
    const r = await fetch(`${base}/rest/v1/${path}`, { headers: auth });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return await r.json() as T;
  };

  interface JobRow { id: number; kind: string; state: string; error: string | null; created_at: string; updated_at: string }
  /** Waits until no job is pending; returns the jobs created in this step. */
  async function waitJobs(since: string, maxMs = 300_000): Promise<JobRow[]> {
    const t0 = Date.now();
    for (;;) {
      const pending = await rest<JobRow[]>(`jobs?select=id&state=in.(queued,running)&created_at=gte.${since}`);
      if (pending.length === 0 || Date.now() - t0 > maxMs) break;
      await sleep(5000);
    }
    return await rest<JobRow[]>(`jobs?select=id,kind,state,error,created_at,updated_at&created_at=gte.${since}&order=id`);
  }
  const dur = (j: JobRow) => Math.round((Date.parse(j.updated_at) - Date.parse(j.created_at)) / 1000);
  const show = (name: string, t: Turn) =>
    log(`- ${name}: ${t.ms} мс; сцены: ${t.scenes.join(", ") || "—"}; ${t.errors.length ? `ошибки: ${t.errors.join(", ")}; ` : ""}${t.toasts.length ? `тосты: ${t.toasts.join("; ")}; ` : ""}ответ: «${t.says.join(" ")}»`);

  log(`# Живой прогон этапа 3`);
  log(``);
  log(`${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. Развёрнутые функции, настоящие Haiku 5.5 (разговор) и Opus 5.5 (сценарии), вход владельца через бота. Скрипт: \`supabase/functions/_eval/live-content.ts\`.`);
  log(``);
  log(`## Ходы`);
  log(``);

  // 1. today
  let since = new Date().toISOString();
  const t1 = await turn({ text: "Что у нас на сегодня?" });
  show("«Что у нас на сегодня?»", t1);
  const j1 = await waitJobs(since);
  for (const j of j1) log(`  - задача ${j.kind}: ${j.state}${j.error ? ` (${j.error})` : ""}, ${dur(j)} с`);
  const done1 = j1.find((j) => j.state === "done");
  if (done1) show("  объявление (job_done)", await turn({ event: { event: "job_done", job_id: done1.id } }));
  const t1b = await turn({ text: "Что у нас на сегодня?" });
  show("«Что у нас на сегодня?» ещё раз", t1b);

  // 2. a new script
  since = new Date().toISOString();
  const t2 = await turn({ text: "Напиши ещё один сценарий про утро перед съёмкой" });
  show("«Напиши ещё один сценарий про утро перед съёмкой»", t2);
  const j2 = await waitJobs(since);
  for (const j of j2) log(`  - задача ${j.kind}: ${j.state}${j.error ? ` (${j.error})` : ""}, ${dur(j)} с`);

  // 3. a revision of the first script of today (by hand, app-actions)
  interface Script { id: number; title: string; hook: string; revision: number; status: string; beats: { label: string; text: string }[]; cta: string; duration_sec: number; topic_id: number | null }
  const before = await rest<Script[]>(`scripts?select=id,title,hook,revision,status,beats,cta,duration_sec,topic_id&day=eq.${day}&order=id`);
  if (before[0]) {
    since = new Date().toISOString();
    const r = await fetch(`${base}/functions/v1/app-actions`, {
      method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "script_revise", payload: { id: before[0].id, instruction: "сделай хук жёстче" } }),
    });
    log(`- правка «сделай хук жёстче» (app-actions): ${r.status}`);
    const j3 = await waitJobs(since);
    for (const j of j3) log(`  - задача ${j.kind}: ${j.state}${j.error ? ` (${j.error})` : ""}, ${dur(j)} с`);
  }

  // 4. Telegram
  const t4 = await turn({ text: "Отправь сценарии в телеграм" });
  show("«Отправь сценарии в телеграм»", t4);

  // what was written
  const topics = await rest<{ id: number; title: string; why: string; color: string }[]>(`topics?select=id,title,why,color&day=eq.${day}&order=color`);
  const scripts = await rest<Script[]>(`scripts?select=id,title,hook,revision,status,beats,cta,duration_sec,topic_id&day=eq.${day}&order=id`);
  log(``);
  log(`## Темы на сегодня`);
  log(``);
  for (const t of topics) log(`- **${t.color.toUpperCase()}. ${t.title}** — ${t.why}`);
  log(``);
  log(`## Сценарии`);
  for (const s of scripts) {
    log(``);
    log(`### ${s.title} (≈ ${s.duration_sec} с, версия ${s.revision}, ${s.status})`);
    log(``);
    log(`Хук: ${s.hook}`);
    for (const b of s.beats) log(`- ${b.label}: ${b.text}`);
    log(`Призыв: ${s.cta}`);
  }
  const revised = before[0] ? scripts.find((s) => s.id === before[0]!.id) : null;
  if (revised && before[0]) {
    log(``);
    log(`## Правка хука`);
    log(``);
    log(`- было (версия ${before[0].revision}): ${before[0].hook}`);
    log(`- стало (версия ${revised.revision}): ${revised.hook}`);
  }
  log(``);
  await Deno.writeTextFile(new URL("../../../docs/stages/stage-3-live.md", import.meta.url), lines.join("\n") + "\n");
}
