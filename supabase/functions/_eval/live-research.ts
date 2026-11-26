// Stage 4 live check (SPEC §15): the first competitor research on real Instagram accounts against the deployed
// functions with the real Apify, Scribe and Opus 5.5 via Batches. Costs money (~$0.2–0.4): only on the owner's request.
//   SUPABASE_URL=… SUPABASE_ANON_KEY=… deno run -A _eval/live-research.ts --yes --accounts a,b,c [--own me]
// Sign-in is the device login through the bot (the owner confirms the code). Competitors are added the way the
// settings scene adds them (REST under RLS), the run starts with app-actions research_run, and the minute jobs-tick
// moves it on. Writes docs/stages/stage-4-live.md; the cost per row of usage_events is added from the database.
import { localDay } from "../_shared/ration.ts";
import { deviceLogin, need } from "./smoke-live.ts";
import type { ResearchStats } from "../_shared/types.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const FINAL = new Set(["done", "failed"]);
const MAX_WAIT_MS = 45 * 60_000;

interface RunRow { id: number; kind: string; state: string; stats: ResearchStats | null; error: string | null; video_ids: number[]; started_at: string; updated_at: string; finished_at: string | null }
interface Topic { id: number; title: string; why: string; color: string; source: string; evidence_video_ids: number[] }
interface Video { id: number; username: string; url: string; views: number | null; posted_at: string | null; caption: string | null; transcript: string | null }
interface Script { id: number; title: string; hook: string; topic_id: number | null; duration_sec: number }

function accountsArg(): string[] {
  const i = Deno.args.indexOf("--accounts");
  const raw = i >= 0 ? Deno.args[i + 1] ?? "" : "";
  const list = raw.split(",").map((s) => s.trim().replace(/^@/, "").toLowerCase()).filter(Boolean);
  if (list.length < 1 || list.length > 10 || !list.every((u) => /^[a-z0-9._]{1,30}$/.test(u))) {
    console.error("--accounts: 1–10 Instagram usernames separated by commas");
    Deno.exit(1);
  }
  return list;
}

if (import.meta.main) {
  if (!Deno.args.includes("--yes")) {
    console.error("This run calls Apify, ElevenLabs Scribe and Claude Opus 5.5 and costs money (~$0.2–0.4). Run with --yes only on the owner's request.");
    Deno.exit(1);
  }
  const accounts = accountsArg();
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
  const rest = async <T>(path: string): Promise<T> => {
    const r = await fetch(`${base}/rest/v1/${path}`, { headers: auth });
    if (!r.ok) throw new Error(`${path}: ${r.status}`);
    return await r.json() as T;
  };
  const stamp = (iso: string) => iso.slice(11, 19);

  log(`# Живой прогон этапа 4`);
  log(``);
  log(`${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC. Развёрнутые функции, настоящие Apify (\`apify/instagram-reel-scraper\`), ElevenLabs Scribe и Opus 5.5 через Batches; вход владельца через бота. Скрипт: \`supabase/functions/_eval/live-research.ts\`.`);
  log(``);

  // 1. the blogger's own account (settings, «свой Instagram») and competitors, as the settings scene adds them
  log(`## Конкуренты`);
  log(``);
  const ownAt = Deno.args.indexOf("--own");
  const own = ownAt >= 0 ? (Deno.args[ownAt + 1] ?? "").replace(/^@/, "").toLowerCase() : "";
  if (own) {
    const r = await fetch(`${base}/rest/v1/profiles?id=eq.${userId}`, {
      method: "PATCH",
      headers: { ...auth, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ ig_username: own }),
    });
    log(`- свой Instagram @${own}: ${r.ok ? "записан в профиль" : `ошибка ${r.status} ${await r.text()}`}`);
  }
  for (const username of accounts) {
    const r = await fetch(`${base}/rest/v1/competitors`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: userId, platform: "instagram", username }),
    });
    log(`- @${username}: ${r.status === 201 ? "добавлен" : r.status === 409 ? "уже был" : `ошибка ${r.status} ${await r.text()}`}`);
  }
  log(``);

  // 2. the run
  const t0 = Date.now();
  const start = await fetch(`${base}/functions/v1/app-actions`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "research_run", payload: {} }),
  });
  const started = await start.json() as { run?: { id: number; kind: string; state: string }; error?: { code: string } };
  log(`## Разбор`);
  log(``);
  log(`- \`research_run\` (app-actions): ${start.status}${started.run ? `, разбор ${started.run.id} (${started.run.kind})` : `, ${JSON.stringify(started.error)}`}`);
  if (!started.run) {
    await Deno.writeTextFile(new URL("../../../docs/stages/stage-4-live.md", import.meta.url), lines.join("\n") + "\n");
    Deno.exit(1);
  }
  const runId = started.run.id;
  let last = "";
  let run: RunRow | undefined;
  for (;;) {
    [run] = await rest<RunRow[]>(`research_runs?select=id,kind,state,stats,error,video_ids,started_at,updated_at,finished_at&id=eq.${runId}`);
    if (run && run.state !== last) {
      const s = run.stats ?? {};
      const extra = run.state === "transcribing" ? `, собрано ${s.collected ?? 0}, новых ${s.new ?? 0}, сильных ${s.strong ?? 0}` : run.state === "analyzing" ? `, расшифровано ${s.transcribed ?? 0}` : "";
      log(`- ${stamp(run.updated_at)} UTC: ${run.state}${extra} (${Math.round((Date.now() - t0) / 1000)} с от старта)`);
      last = run.state;
    }
    if (!run || FINAL.has(run.state) || Date.now() - t0 > MAX_WAIT_MS) break;
    await sleep(15_000);
  }
  if (run && !FINAL.has(run.state)) log(`- за ${MAX_WAIT_MS / 60_000} мин не закончился, остановился на \`${run.state}\`; дальше его ведёт \`jobs-tick\``);
  if (run) {
    const s = run.stats ?? {};
    log(``);
    log(`Итог: \`${run.state}\`${run.error ? `, ошибка «${run.error}»` : ""}. Роликов в разборе: ${run.video_ids.length}; собрано ${s.collected ?? "—"}, сильных ${s.strong ?? "—"}, в анализ ${s.analysis_ids?.length ?? "—"}, расшифровано ${s.transcribed ?? "—"}${s.fallback ? "; темы по нише (fallback)" : ""}. Время: ${run.finished_at ? Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000) : "—"} с.`);
    if (s.missing?.length) log(`Не найдены: ${s.missing.map((u) => `@${u}`).join(", ")}.`);
    if (s.private?.length) log(`Закрыты: ${s.private.map((u) => `@${u}`).join(", ")}.`);
  }
  const comps = await rest<{ username: string; status: string; last_collected_at: string | null }[]>(`competitors?select=username,status,last_collected_at&order=username`);
  log(``);
  log(`Статусы конкурентов: ${comps.map((c) => `@${c.username} — ${c.status}`).join("; ")}.`);

  // 3. what came out
  const topics = await rest<Topic[]>(`topics?select=id,title,why,color,source,evidence_video_ids&day=eq.${day}&order=id`);
  const ids = [...new Set(topics.flatMap((t) => t.evidence_video_ids))];
  const videos = ids.length ? await rest<Video[]>(`videos?select=id,username,url,views,posted_at,caption,transcript&id=in.(${ids.join(",")})`) : [];
  const scripts = await rest<Script[]>(`scripts?select=id,title,hook,topic_id,duration_sec&day=eq.${day}&order=id`);
  log(``);
  log(`## Темы на сегодня`);
  for (const t of topics.filter((x) => x.source === "research")) {
    log(``);
    log(`### ${t.color.toUpperCase()}. ${t.title}`);
    log(``);
    log(t.why);
    log(``);
    for (const vid of t.evidence_video_ids) {
      const v = videos.find((x) => x.id === vid);
      if (v) log(`- доказательство: @${v.username}, ${v.views ?? "?"} просмотров, ${v.posted_at?.slice(0, 10) ?? "?"}, ${v.transcript ? "с расшифровкой" : "без расшифровки"} — ${v.url}`);
    }
    for (const sc of scripts.filter((x) => x.topic_id === t.id)) log(`- сценарий «${sc.title}» (≈ ${sc.duration_sec} с), хук: ${sc.hook}`);
  }
  const niche = topics.filter((x) => x.source === "niche");
  if (niche.length) {
    log(``);
    log(`Темы по нише на тот же день (${niche.length}): ${niche.map((t) => `«${t.title}»`).join(", ")}.`);
  }

  // 4. the scene by voice
  const vt = await fetch(`${base}/functions/v1/voice-turn`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, body: JSON.stringify({ text: "Что залетает у конкурентов?" }) });
  const says: string[] = [];
  const scenes: string[] = [];
  for (const block of (await vt.text()).split("\n\n")) {
    const type = /^event: (.*)$/m.exec(block)?.[1];
    const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}") as Record<string, unknown>;
    if (type === "say") says.push(String(data.text));
    if (type === "scene") scenes.push(String(data.scene));
  }
  log(``);
  log(`## Голосом`);
  log(``);
  log(`- «Что залетает у конкурентов?»: ${vt.status}; сцены: ${scenes.join(", ") || "—"}; ответ: «${says.join(" ")}»`);
  log(``);
  log(`Пользователь: \`${userId}\`, разбор: ${runId}.`);
  log(``);
  await Deno.writeTextFile(new URL("../../../docs/stages/stage-4-live.md", import.meta.url), lines.join("\n") + "\n");
}
