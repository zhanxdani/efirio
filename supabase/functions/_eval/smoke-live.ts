// pnpm smoke:live (SPEC §15 stage 1, N-1): 20 live spoken turns against the deployed functions; measures the
// time from the end of the phrase (the upload starts) to the first byte of the first spoken sentence.
// Costs money (~$0.06: Scribe, Haiku, Flash): run only on the owner's request, with --yes.
// Env: SUPABASE_URL, SUPABASE_ANON_KEY (public values only). Sign-in is the normal device login (F-3): the script
// prints the code and the Telegram link, the owner confirms it in the bot. No password or secret is handled here.
// macOS only: phrases are spoken by `say -v Milena` and converted by `afconvert`.

export const PHRASES = [
  "Привет, ты меня слышишь?",
  "Покажи рацион",
  "Что у нас на сегодня?",
  "Открой сценарии",
  "Покажи конкурентов",
  "Открой настройки",
  "Как дела?",
  "Скажи что-нибудь короткое",
  "Сколько сейчас времени?",
  "Посмотри на меня",
  "Открой сегодня",
  "Покажи рацион ещё раз",
  "Спасибо",
  "Какой сегодня день недели?",
  "Ты умеешь монтировать ролики?",
  "Открой камеру",
  "Что ты умеешь?",
  "Давай начнём",
  "Пока не снимаем, просто поговорим",
  "Хорошо, до связи",
];

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))] ?? 0;

export function need(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`env ${name} is not set`);
  return v;
}

async function speak(text: string, dir: string): Promise<Uint8Array> {
  const aiff = `${dir}/p.aiff`;
  const wav = `${dir}/p.wav`;
  for (const [cmd, args] of [["say", ["-v", "Milena", "-o", aiff, text]], ["afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav]]] as const) {
    const r = await new Deno.Command(cmd, { args: [...args] }).output();
    if (!r.success) throw new Error(`${cmd} failed`);
  }
  return await Deno.readFile(wav);
}

interface Row {
  phrase: string;
  transcript: string;
  firstAudioMs: number | null;
  stt: number | null;
  llmFirst: number | null;
  total: number | null;
  error: string | null;
}

async function turn(base: string, anon: string, token: string, audio: Uint8Array, phrase: string): Promise<Row> {
  const row: Row = { phrase, transcript: "", firstAudioMs: null, stt: null, llmFirst: null, total: null, error: null };
  const fd = new FormData();
  fd.set("audio", new Blob([audio], { type: "audio/wav" }), "turn.wav");
  const t0 = performance.now();
  const res = await fetch(`${base}/functions/v1/voice-turn`, { method: "POST", headers: { apikey: anon, Authorization: `Bearer ${token}` }, body: fd });
  if (!res.ok || !res.body) {
    row.error = `http ${res.status}`;
    return row;
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  let firstAudio: Promise<void> | null = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += value;
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const type = /^event: (.*)$/m.exec(block)?.[1];
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? "{}") as Record<string, unknown>;
      if (type === "transcript") row.transcript = String(data.text ?? "");
      if (type === "error") row.error = String(data.code);
      if (type === "say" && typeof data.id === "string" && !firstAudio) {
        const id = data.id;
        firstAudio = (async () => {
          const r = await fetch(`${base}/functions/v1/tts`, {
            method: "POST",
            headers: { apikey: anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ id }),
          });
          if (!r.ok || !r.body) {
            row.error = `tts ${r.status}`;
            return;
          }
          const rd = r.body.getReader();
          const first = await rd.read();
          if (!first.done) row.firstAudioMs = Math.round(performance.now() - t0);
          while (!(await rd.read()).done) { /* drain */ }
        })();
      }
      if (type === "done") {
        const tm = (data.timings ?? {}) as Record<string, number>;
        row.stt = tm.stt_ms ?? null;
        row.llmFirst = tm.llm_first_ms ?? null;
        row.total = tm.total_ms ?? null;
      }
    }
  }
  await firstAudio;
  return row;
}

/** F-3 device login: auth-start, the owner picks the code in the bot, auth-poll (at most 9 polls a minute: the
 *  auth-* functions allow 10 per minute per IP). */
export async function deviceLogin(base: string, anon: string): Promise<string> {
  const post = (fn: string, body: unknown) =>
    fetch(`${base}/functions/v1/${fn}`, { method: "POST", headers: { apikey: anon, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const start = await post("auth-start", {});
  if (!start.ok) throw new Error(`auth-start ${start.status}`);
  const s = (await start.json()) as { public_id: string; secret: string; match_code: string; tg_link: string };
  console.log(`LOGIN: открой ${s.tg_link} и выбери код ${s.match_code}`);
  for (let i = 0; i < 45; i++) {
    await new Promise((r) => setTimeout(r, 7000));
    const res = await post("auth-poll", { public_id: s.public_id, secret: s.secret });
    if (!res.ok) continue;
    const p = (await res.json()) as { status: string; session?: { access_token: string } };
    if (p.status === "approved" && p.session) return p.session.access_token;
    if (p.status === "denied" || p.status === "expired") throw new Error(`login ${p.status}`);
  }
  throw new Error("login timed out");
}

if (import.meta.main) {
  if (!Deno.args.includes("--yes")) {
    console.error("smoke:live calls ElevenLabs and Claude and costs money. Run with --yes only on the owner's request.");
    Deno.exit(1);
  }
  const base = need("SUPABASE_URL").replace(/\/$/, "");
  const anon = need("SUPABASE_ANON_KEY");
  const token = await deviceLogin(base, anon);

  // Like the app on a wave press: boot both functions first (cold starts are not what N-1 measures).
  await fetch(`${base}/functions/v1/tts`, { method: "POST", headers: { apikey: anon, "Content-Type": "application/json" }, body: JSON.stringify({ warm: true }) }).then((r) => r.body?.cancel());
  await fetch(`${base}/functions/v1/voice-turn`, {
    method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ event: "session_start" }),
  }).then((r) => r.text());
  const dir = await Deno.makeTempDir();
  const rows: Row[] = [];
  for (const p of PHRASES) {
    const row = await turn(base, anon, token, await speak(p, dir), p);
    rows.push(row);
    console.log(JSON.stringify(row));
    await new Promise((r) => setTimeout(r, 1500));
  }
  await Deno.remove(dir, { recursive: true });

  const ok = rows.filter((r) => r.firstAudioMs !== null).map((r) => r.firstAudioMs!);
  const p50 = pct(ok, 0.5);
  const p90 = pct(ok, 0.9);
  const md = [
    `# Живой прогон голоса (SPEC N-1)`,
    ``,
    `${new Date().toISOString().slice(0, 10)}. ${rows.length} ходов: фраза озвучена голосом Milena (macOS), WAV 16 кГц уходит в \`voice-turn\`, первое предложение — в \`tts\`. Время — от начала отправки (конец фразы) до первого байта звука, с этого Mac.`,
    ``,
    `- Первый звук: p50 ${p50} мс (норма ≤ 2500), p90 ${p90} мс (норма ≤ 4000). ${p50 <= 2500 && p90 <= 4000 ? "Норма выполнена." : "Норма НЕ выполнена."}`,
    `- Ходов с озвучкой: ${ok.length} из ${rows.length}.`,
    ``,
    `| Фраза | Распознано | Первый звук, мс | STT, мс | Claude первый токен, мс | Ход, мс | Ошибка |`,
    `|---|---|---|---|---|---|---|`,
    ...rows.map((r) => `| ${r.phrase} | ${r.transcript} | ${r.firstAudioMs ?? "—"} | ${r.stt ?? "—"} | ${r.llmFirst ?? "—"} | ${r.total ?? "—"} | ${r.error ?? ""} |`),
    ``,
  ].join("\n");
  // --stage2: the re-measure after the pre-tool phrase (stage 2) goes to its own file, stage 1 stays as it was
  const out = Deno.args.includes("--stage2") ? "stage-2-smoke.md" : "stage-1-smoke.md";
  await Deno.writeTextFile(new URL(`../../../docs/stages/${out}`, import.meta.url), md);
  console.log(md);
}
