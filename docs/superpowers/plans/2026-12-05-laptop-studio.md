# Студия на ноутбуке — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** на ноутбуке съёмка открывается студией на весь экран: суфлёр, который идёт за голосом и сверяется со сценарием на паузах, зеркало 9:16 с переключателями, «Проверь кадр» от Эфи и «Дубль снят»; сценарии делятся на «в кадре» и «говорю»; у съёмки свой дневной лимит 20 минут.

**Architecture:** общий модуль разбиения сценария на слова (`script-words.ts` на сервере и его копия `words.ts` в приложении, один набор примеров); сервер в `voice-turn` (`mode=shoot`) сверяет хвост фразы со словами сценария и отдаёт только номер слова (`position`); новый `app-actions` `frame_check` — один вызов Haiku 5.5 с кадром; лимит съёмки — новая миграция и вид лимита `shoot`. В приложении — чистая модель суфлёра (`prompter.ts`), стор студии, «тихий» режим голосового сеанса (фразы уходят, не останавливая микрофон), экран студии вместо трёх колонок при сцене `shoot` на ноутбуке.

**Tech Stack:** Deno (Supabase Edge Functions), TypeScript strict, Postgres + pgTAP, React 18 + zustand + Tailwind 4, Vitest + Testing Library, Playwright, Anthropic SDK (`npm:@anthropic-ai/sdk@1`).

**Spec:** `docs/superpowers/specs/2026-12-05-laptop-studio-design.md` (утверждён владельцем 05.12.2026). Прототип: `docs/superpowers/specs/2026-12-05-laptop-studio-prototype.html`.

## Global Constraints

- Автотесты только в `SERVICES_MODE=mock`; живые прогоны и живая проверка кадра — только по прямой просьбе владельца.
- Схема БД — только новой миграцией `supabase/migrations/20261205000018_shoot_limit.sql`, с pgTAP-тестом.
- TypeScript strict, без `any`; все строки UI — ключи в `apps/web/src/i18n/ru.json`.
- В режиме `shoot` модель разговора не вызывается, ничего не озвучивается, текст фразы не отправляется в ответ и не хранится (F-43); в ответ — только `command`, `position`, `error`, `done`.
- Проверка кадра говорит только о свете, фоне, лишних предметах и положении лица; никогда о внешности (лице, теле, весе, возрасте, коже, волосах, одежде, макияже, усталом виде), не узнаёт людей, не описывает детей и других людей.
- Кадры (F-24: JPEG, длинная сторона ≤ 768 px, качество 0,7, ≤ 150 КБ) нигде не сохраняются.
- Числа из дизайна: линия чтения 38 %; текст `clamp(34px, 3.6vw, 64px)`, межстрочный 1,28; начальный темп 2,6 слова/с; темп 1,5–4,5; множитель ↑/↓ ×1,1, 0,7–1,5; задержка остановки 0,35 с; конец дубля — 2 с тишины после последнего слова; хвост фразы ≤ 5 с; окно сверки от `pos − 30` до `pos + 60`; проверок кадра ≤ 12 в час; лимит съёмки `daily_shoot_seconds` = 1200; таймаут проверки 10 с.
- Перед кодом с Claude API (задача 5) загрузить скилл `claude-api`.
- Код в `_shared/script-words.ts` и `_shared/shoot.ts` — только стираемый синтаксис TypeScript (без `enum`, без свойств-параметров): мок-API под Node 22 импортирует эти файлы напрямую.
- Deno — из `supabase/functions`: `export PATH=$HOME/.deno/bin:$PATH; SERVICES_MODE=mock deno test --no-check --allow-env <путь>`; pgTAP — `runuser -u postgres -- env HOME=/tmp TMPDIR=/tmp /opt/node22/bin/node scripts/local-db/run.mjs`; приложение — `pnpm --filter web exec vitest run <путь>`, `pnpm typecheck`.
- Коммиты: `git -c user.name=zhanxdani -c user.email=103193228+zhanxdani@users.noreply.github.com commit`, ветка `claude/intelligent-franklin-i5s02i`, в конце сообщения строки `Co-Authored-By` и `Claude-Session` из напоминания о коммитах. В `main`, в живую базу и в функции — только с согласия владельца.

## Review Focus

- Две фразы в полёте, ответы пришли не по порядку: более старый `position` не двигает текст назад. Тест — задача 6 (`applyPosition` с `seq`).
- Старый сценарий из одних «Объясняю, что…»: все биты без слов. Суфлёр стоит на каждом таком шаге, «дальше» ведёт дальше, конец дубля срабатывает только после слов призыва. Тест — задача 6.
- Нет доступа к микрофону в студии: переключатель «Микрофон» сам выключается с пояснением, текст идёт сам с темпом, пробел — пауза. Тест — задача 8.
- Нет камеры или отказ в доступе: на месте зеркала «Камера выключена», «Проверь кадр» пропускается, сразу суфлёр. Тест — задача 9.
- Выход из студии посреди дубля (×, окно сузилось меньше 1024 px): микрофон студии и камера отпущены, режим «рации» из профиля восстановлен, экран снова может гаснуть, полный экран закрыт; новый вход — дубль 1. Тест — задача 8.

---

### Task 1: Формат шага «в кадре» / «говорю» на сервере

**Files:**
- Create: `supabase/functions/_shared/script-words.ts`, `supabase/functions/_shared/fixtures/script-words.json`, `supabase/functions/_shared/script-words.test.ts`
- Modify: `supabase/functions/_shared/types.ts:261-264` (Beat), `supabase/functions/_shared/content.ts` (BEAT_SCHEMA, WRITER_SYSTEM, validateScript, mockScript), `supabase/functions/_shared/research.ts` (ANALYSIS_SYSTEM строка формата ~160, мок `createMockAnalyzer`), `supabase/functions/_shared/content-service.ts:305-308` (scriptText)
- Test: `supabase/functions/_shared/content.test.ts`, `supabase/functions/_shared/script-words.test.ts`

**Interfaces:**
- Produces (`script-words.ts`, общие для сервера, мок-API и копии в приложении):
  - `interface SplitBeat { show: string; say: string }`
  - `splitBeat(b: { label: string; text: string; show?: string }): SplitBeat`
  - `normalizeWord(token: string): string`
  - `tokenize(say: string): string[]` — слова для показа
  - `interface ScriptWords { words: string[]; stepStarts: number[]; shows: string[]; labels: string[] }`
  - `scriptWords(s: { hook: string; beats: Beat[]; cta: string }): ScriptWords` — шаги: хук (label «хук»), биты, призыв (label «призыв»)
  - `Beat` в `types.ts`: `{ label: string; text: string; show?: string }`

- [ ] **Step 1: Набор примеров `fixtures/script-words.json`**

Два массива. `split` — `{ beat, expect }`:
- `{label:"одежда", text:"Показываю вещи, которые приготовила с вечера. Говорю: утром у меня нет сил выбирать, поэтому решаю всё накануне."}` → `{show:"Показываю вещи, которые приготовила с вечера.", say:"утром у меня нет сил выбирать, поэтому решаю всё накануне."}`
- `{label:"для рук", text:"Достаю перчатки и крем для рук. Объясняю, что без них руки на ветру быстро обветриваются."}` → `{show: <весь text>, say:""}`
- `{label:"заварка", text:"Завариваю крепкий чёрный чай в чайнике. Говорю, что у меня в семье всегда делали его покрепче."}` → `{show: <весь text>, say:""}`
- `{label:"кадр 1", text:"Ставлю чайник и открываю шторы: свет — мой будильник."}` → `{show:"", say: <весь text>}`
- новый формат `{label:"кадр 1", show:"  Крупно чайник ", text:" Ставлю чайник. "}` → `{show:"Крупно чайник", say:"Ставлю чайник."}`
- новый формат без слов `{label:"нарезка", show:"Быстрая нарезка сборов", text:""}` → `{show:"Быстрая нарезка сборов", say:""}`

`words` — `{ script, expect: { words, stepStarts } }`:
- сценарий из прототипа: hook «Я встаю в шесть — и вот что я делаю первым делом.»; beats «Ставлю чайник и открываю шторы: свет — мой будильник.», «Пять минут на растяжку, пока малыш ещё спит.», «Кофе и план на день — три пункта, не больше.»; cta «Напиши в комментариях, во сколько встаёшь ты.» → 43 слова, `stepStarts: [0, 11, 19, 27, 36]`, `words[3] === "шесть —"`, `words[15] === "шторы:"`, `words[16] === "свет —"`.
- сценарий с битом без слов (`show` есть, `text` пустой) между двумя битами со словами → у бита без слов `stepStarts[k] === stepStarts[k+1]`.
- hook «Моё утро за 30 секунд» → слова `["Моё","утро","за","30","секунд"]`.

- [ ] **Step 2: Тесты `script-words.test.ts` по набору (JSON — через `import fixture from "./fixtures/script-words.json" with { type: "json" }`)**

```ts
Deno.test("splitBeat: old and new beats", () => { for (const c of fixture.split) assertEquals(splitBeat(c.beat), c.expect); });
Deno.test("scriptWords: words and step starts", () => { for (const c of fixture.words) { const w = scriptWords(c.script); assertEquals(w.words, c.expect.words); assertEquals(w.stepStarts, c.expect.stepStarts); } });
Deno.test("normalizeWord", () => {
  assertEquals(normalizeWord("Встаёшь,"), "встаешь"); assertEquals(normalizeWord("—"), ""); assertEquals(normalizeWord("30"), "30");
});
```

- [ ] **Step 3: Тесты в `content.test.ts`**

- `validateScript` принимает шаг `{label, show, text}` и шаг без слов с непустым `show`; шаг без `show` и без `text` → `WriterError`; `show` длиннее 200 обрезается до 200; у шага без ключа `show` во входе ключа `show` нет и в выходе.
- мок-сценарист и мок-разбор отдают шаги с непустым `show` у каждого бита.
- `scriptText` на шаге `{label:"кадр 1", show:"Крупно чайник", text:"Ставлю чайник."}` содержит строки `1. кадр 1: Ставлю чайник.` и `   В кадре: Крупно чайник`; на старом шаге «… Говорю: X» — `1. <label>: X` и строку «В кадре:»; на шаге без слов — `1. <label>: —`.
- `SCRIPT_SCHEMA` требует у шага `label`, `show`, `text`; `WRITER_SYSTEM` и `ANALYSIS_SYSTEM` содержат «дословно».

- [ ] **Step 4: Запустить — падают**

Run: `cd supabase/functions && export PATH=$HOME/.deno/bin:$PATH && SERVICES_MODE=mock deno test --no-check --allow-env _shared/script-words.test.ts _shared/content.test.ts`
Expected: FAIL (нет модуля `script-words.ts`, нет `show`).

- [ ] **Step 5: Реализовать `script-words.ts`**

- `normalizeWord`: нижний регистр, `ё`→`е`, оставить только буквы и цифры (`/[^\p{L}\p{N}]/gu` → "").
- `tokenize`: делить по пробелам; токен, у которого `normalizeWord` пустой («—», «–», «...»), приклеивается через пробел к предыдущему (первый — к следующему).
- `splitBeat` по порядку: есть строка `show` → обе части `trim()`; иначе `/^(.*?)\s*Говорю:\s*(.+)$/s` → `show` = до, `say` = после; иначе `/(^|[.!?…]\s+)(Говорю|Объясняю|Рассказываю),?\s+что/i` → весь текст в `show`, `say` пустой; иначе всё — `say`.
- `scriptWords`: шаги `[{label:"хук", text:hook}, ...beats, {label:"призыв", text:cta}]`; `stepStarts[i]` — номер первого слова шага (у шага без слов — номер первого слова следующего шага).

- [ ] **Step 6: Формат в сценаристе и разборе**

- `BEAT_SCHEMA`: `label` как было; `show` — «Что делать или показать в кадре, коротко; пусто, если только говоришь»; `text` — «Дословно, что блогер говорит вслух в этом шаге, от первого лица, одно-два предложения; без «говорю, что» и «объясняю, что»; пусто, если в шаге только действие»; `required: ["label", "show", "text"]`.
- `WRITER_SYSTEM`: строка формата — «…от трёх до шести шагов; у шага короткая подпись, что делать в кадре (show) и дословный текст, который блогер говорит вслух (text)…»; новое правило: «- text — ровно те слова, которые блогер произнесёт: целиком, от первого лица, без пересказа («говорю, что…», «объясняю, что…»). Действия и что показать — только в show. Хук и призыв — тоже слова, которые произносят.» То же правило — в `ANALYSIS_SYSTEM`.
- `validateScript`: шаг `{label, show?, text}`; `show` — строка до 200 (`clip`), ключ только если во входе была строка; `text` до 400; шаг без слов допустим, если `show` непустой.
- Моки (`mockScript`, `createMockAnalyzer`): у битов `show` и дословный `text` (например `{label:"кадр 1", show:"Крупно: с чего начинается утро", text:"Вот с чего начинается моё утро."}`).
- `scriptText`: через `splitBeat`; `${i + 1}. ${label}: ${say || "—"}` и, если `show` непустой, следующей строкой `   В кадре: ${show}`.

- [ ] **Step 7: Запустить — проходят; весь Deno зелёный**

Run: `cd supabase/functions && export PATH=$HOME/.deno/bin:$PATH && SERVICES_MODE=mock deno test --no-check --allow-env .`
Expected: PASS, без новых падений.

- [ ] **Step 8: Commit** — `Studio: script steps split into shown and spoken parts (server)`

---

### Task 2: Формат шага в приложении

**Files:**
- Create: `apps/web/src/features/studio/words.ts`, `apps/web/src/features/studio/words.test.ts`
- Modify: `apps/web/src/types/db.ts:151` (Beat), `apps/web/src/features/content/store.ts:10-18` (Step, stepsOf), `apps/web/src/features/content/ContentScenes.tsx` (ScriptScene, ShootScene), `apps/web/src/i18n/ru.json`
- Test: `apps/web/src/features/content/content.test.tsx`

**Interfaces:**
- Consumes: набор примеров из задачи 1.
- Produces: `words.ts` — те же имена и сигнатуры, что `script-words.ts` (`splitBeat`, `normalizeWord`, `tokenize`, `scriptWords`, `SplitBeat`, `ScriptWords`); `Beat` в `db.ts` — `{ label: string; text: string; show?: string }`; `Step` в `content/store.ts` — `{ label: string; show: string; text: string }`, где `text` — слова (`say`).

- [ ] **Step 1: `words.test.ts`** — те же три теста по `supabase/functions/_shared/fixtures/script-words.json` (импорт JSON; если `tsc -b` не пускает путь вне проекта — читать через `node:fs` и `JSON.parse`).
- [ ] **Step 2: Тесты в `content.test.tsx`**: экран сценария показывает у шага строку «В кадре: …» (`data-testid="beat-show"`) и слова; суфлёр на телефоне показывает строку «в кадре» над словами; у шага без слов суфлёр показывает текст «в кадре» в `prompter`; старый шаг «… Говорю: X» показан как «в кадре» + X.
- [ ] **Step 3: Запустить — падают.** Run: `pnpm --filter web exec vitest run src/features/studio/words.test.ts src/features/content/content.test.tsx` — Expected: FAIL.
- [ ] **Step 4: Реализовать.** `words.ts` — копия логики задачи 1 (комментарий: держать в паре с `_shared/script-words.ts`, общий набор примеров). `stepsOf` через `splitBeat` (хук и призыв — `show: ""`). В `ScriptScene` под подписью шага — `t("content.in_frame", { show })` мелко (`t-small text-s-ink-3`), если `show` непустой. В `ShootScene` над `prompter` — та же строка; если слов нет — в `prompter` текст `show`. Ключ `content.in_frame`: «В кадре: {{show}}».
- [ ] **Step 5: Запустить — проходят; `pnpm typecheck` зелёный.**
- [ ] **Step 6: Commit** — `Studio: show the in-frame line of a step in the app`

---

### Task 3: Свой дневной лимит съёмки (20 минут)

**Files:**
- Create: `supabase/migrations/20261205000018_shoot_limit.sql`, `supabase/tests/shoot_limit.test.sql`
- Modify: `supabase/functions/_shared/types.ts` (Settings), `supabase/functions/_shared/store.ts:72` (Store), `supabase/functions/_shared/store-supabase.ts:144-180`, `supabase/functions/_shared/testing.ts` (DEFAULT_SETTINGS, MemoryStore), `supabase/functions/_shared/limits.ts`, `supabase/functions/voice-turn/handler.ts:208-260`
- Test: `supabase/functions/_shared/limits.test.ts`, `supabase/functions/voice-turn/handler.test.ts`

**Interfaces:**
- Produces:
  - `Settings.daily_shoot_seconds: number` (по умолчанию 1200)
  - `Store.shootSecondsToday(userId: string): Promise<number>`
  - `LimitKind = "text" | "voice" | "paid" | "shoot"`, `LimitCode` + `"limit_shoot"`
  - `shootSecondsLeft(store: Store, userId: string): Promise<number>`
  - SQL `shoot_seconds_today(uid uuid) returns numeric` (только `service_role`)
  - строки `usage_events` распознавания в `mode=shoot`: `units: { seconds, shoot: 1 }`

- [ ] **Step 1: pgTAP `shoot_limit.test.sql`** (по образцу `functions.test.sql`): `shoot_seconds_today` недоступна `authenticated` (42501); после вставки `stt {"seconds":40}`, `stt {"seconds":90,"shoot":1}`, `tts {"chars":300}` у одного блогера: `voice_seconds_today` = 60, `shoot_seconds_today` = 90; строка `shoot` вчерашних местных суток не считается; `app_settings` содержит `daily_shoot_seconds` = 1200.
- [ ] **Step 2: Deno-тесты.** `limits.test.ts`: `decideLimits(settings, 0, "shoot", 1200, now)` → `limit_shoot`; `…1199…` → ok; пауза и потолок раньше лимита съёмки. `handler.test.ts` (voice-turn): фраза `mode=shoot` пишет `usage` с `units.shoot === 1`, `voiceSecondsToday` не растёт; при 1200 с съёмки за сегодня фраза `mode=shoot` → `error {code:"limit_shoot"}`, а фраза разговора проходит; `done.voice_seconds_left` в `shoot` = 1200 − секунды съёмки.
- [ ] **Step 3: Запустить — падают** (pgTAP и Deno).
- [ ] **Step 4: Миграция.** `insert into app_settings (key, value) values ('daily_shoot_seconds', '1200'::jsonb) on conflict (key) do nothing;` `voice_seconds_today` — как в `20261117000011_research.sql`, плюс `and not (e.units ? 'shoot')`; новая `shoot_seconds_today(uid)` — сумма `units->>'seconds'` строк `kind='stt'` с `units ? 'shoot'` за местные сутки (та же граница, `security definer`, `set search_path = public`), `revoke all … from public, anon, authenticated; grant execute … to service_role`.
- [ ] **Step 5: Хранилища и лимиты.** `MemoryStore.voiceSecondsToday` пропускает `units.shoot`; `MemoryStore.shootSecondsToday`; `supabaseStore.shootSecondsToday` — `rpc("shoot_seconds_today", {uid})`; `getSettings` — `n("daily_shoot_seconds", 1200)`; `decideLimits` — `kind === "shoot" && used >= settings.daily_shoot_seconds` → `limit_shoot`; `shootSecondsLeft` по образцу `voiceSecondsLeft`.
- [ ] **Step 6: `voice-turn`.** `kind` = `voice ? (input.mode === "shoot" ? "shoot" : "voice") : "text"`; `used` для `shoot` — `shootSecondsToday`; в `addUsage` распознавания при `mode=shoot` — `units: { seconds, shoot: 1 }`; `done` в ветке `shoot` — `voice_seconds_left: await shootSecondsLeft(deps.store, userId)`.
- [ ] **Step 7: Запустить — проходят.** pgTAP: команда из Global Constraints — Expected: все тесты `ok`. Deno: весь набор — PASS.
- [ ] **Step 8: Commit** — `Studio: separate daily shoot limit (20 min), migration 0018`

---

### Task 4: Сверка с текстом, событие `position`, команда «заново»

**Files:**
- Modify: `supabase/functions/_shared/shoot.ts`, `supabase/functions/voice-turn/handler.ts` (TurnInput, readInput, ветка `shoot`)
- Test: `supabase/functions/_shared/shoot.test.ts` (создать, если нет), `supabase/functions/voice-turn/handler.test.ts`

**Interfaces:**
- Consumes: `normalizeWord`, `scriptWords` (задача 1); `Store.getScript(userId, id)`.
- Produces:
  - `ShootCommand = "next" | "back" | "stop" | "shot" | "again"`
  - `alignPhrase(words: string[], heard: string, pos: number): number | null` — `words` уже нормализованы; возвращает номер слова после последнего совпавшего
  - `ALIGN_BEHIND = 30`, `ALIGN_AHEAD = 60`
  - вход `voice-turn`: поле `pos` (целое 0..10000, иначе `null`); событие SSE `position` `{ word: number }`

- [ ] **Step 1: Тесты `alignPhrase`** на словах сценария из прототипа (`W = scriptWords(script).words.map(normalizeWord)`, 43 слова):

```ts
assertEquals(alignPhrase(W, "ставлю чайник и открываю шторы", 11), 16);
assertEquals(alignPhrase(W, "ставлю чайничек и открываю штору", 11), 16);    // окончание и одна буква
assertEquals(alignPhrase(W, "пять минут на растяжку пока малыш", 11), 25);   // пропустила предложение
assertEquals(alignPhrase(W, "свет мой будильник", 27), 19);                  // вернулась назад
assertEquals(alignPhrase(W, "ой подожди секунду", 11), null);                // посторонняя речь
assertEquals(alignPhrase(W, "дальше", 11), null);                            // одно слово — не сверка
assertEquals(alignPhrase([], "ставлю чайник", 0), null);
const short = ["мое", "утро", "за", "30", "секунд"];
assertEquals(alignPhrase(short, "моё утро за тридцать секунд", 0), 5);     // цифры словами
const far = [...Array(80).fill("ля"), "напиши", "в", "комментариях"];
assertEquals(alignPhrase(far, "напиши в комментариях", 0), null);            // вне окна
```

Команды: `matchCommand("заново")`, `("ещё дубль")`, `("сначала")` → `"again"`; `("снято, ещё дубль")` → `"shot"`.

- [ ] **Step 2: Тесты `voice-turn`** (`x-mock-transcript`, сценарий из прототипа сохранён в `MemoryStore`): `mode=shoot`, `script_id`, `pos=11`, «ставлю чайник и открываю шторы» → событие `position {word:16}`, нет `command`, нет `transcript`, в теле ответа нет слова «чайник», в `messages` ничего не добавилось; сценарий с битом «А дальше я ставлю чайник.» и `pos` на этом бите, фраза «а дальше я ставлю чайник» → `position`, нет `command`; «дальше» → `command next`, нет `position`; «заново» → `command again`; без `pos` → как раньше (только команда); чужой `script_id` → нет `position`.
- [ ] **Step 3: Запустить — падают.**
- [ ] **Step 4: Реализовать `alignPhrase`.** Слова фразы: `tokenize` + `normalizeWord`, пустые выкинуть; меньше двух слов → `null`. Окно `[max(0, pos − 30), min(n, pos + 60))`. Совпадение слов: равны; или у обоих ≥ 4 букв и общее начало ≥ `min(5, длина короткого)`; или оба ≥ 5 букв и расстояние Левенштейна ≤ 1; или число цифрами ↔ числительное (небольшая таблица 0–20, 30–90, 100; сравнивать по началу слова, как выше). Лучшее монотонное сопоставление (наибольшая общая подпоследовательность фразы и окна; при равенстве — то, что кончается ближе к `pos` и позже). Принять, если совпало ≥ `min(3, слов фразы)` и ≥ половины слов фразы; вернуть номер последнего совпавшего слова сценария + 1.
- [ ] **Step 5: Реализовать в `voice-turn`.** `pos` разбирать отдельно от `intOrNull` (0 допустим). В ветке `shoot`: если есть `scriptId` и `pos` — начать `deps.store.getScript(userId, scriptId).catch(() => null)` до распознавания; после: совпадение → `send("position", { word })` и команду не искать; иначе — `matchCommand` как сейчас (с `again`). «Снято» по-прежнему ставит `shot`.
- [ ] **Step 6: Запустить — проходят; весь Deno зелёный.**
- [ ] **Step 7: Commit** — `Studio: align shoot phrases with the script, position event, «заново»`

---

### Task 5: «Проверь кадр» на сервере

**Files:**
- Create: `supabase/functions/_shared/frame-check.ts`, `supabase/functions/_shared/frame-check-live.ts`, `supabase/functions/_shared/frame-check.test.ts`
- Modify: `supabase/functions/app-actions/handler.ts` (ActionDeps, multipart), `supabase/functions/app-actions/index.ts`, `supabase/functions/_shared/runtime.ts`
- Test: `supabase/functions/app-actions/handler.test.ts`

**Interfaces:**
- Consumes: `checkLimits` (`_shared/limits.ts`), `Store.rateLimitHit(key, max, windowSec)`, `recordLlmUsage(store, userId, "llm_live", model, usage, prices)`, `WriterResult<T>` (`content.ts`), `LIVE_MODEL` (`claude-live.ts`).
- Produces (`frame-check.ts`):
  - `type FrameCheckKey = "light" | "background" | "face"`
  - `interface FrameCheckItem { key: FrameCheckKey; ok: boolean; note: string; cell: number | null }`
  - `interface FrameCheck { summary: string; checks: FrameCheckItem[] }` — ровно три пункта в порядке light, background, face
  - `interface FrameChecker { check(frame: Uint8Array, tone: Tone): Promise<WriterResult<FrameCheck>> }`
  - `class FrameCheckError extends Error {}`, `FRAME_CHECK_SCHEMA`, `FRAME_CHECK_SYSTEM`, `frameCheckPrompt(tone: Tone): string`, `validateFrameCheck(v: unknown): FrameCheck`, `createMockFrameChecker(opts?: { fail?: boolean }): FrameChecker`, `FRAME_CHECKS_PER_HOUR = 12`
  - `createLiveFrameChecker(): FrameChecker` (`frame-check-live.ts`), `runtimeFrameChecker(): FrameChecker` (`runtime.ts`)
  - `app-actions` multipart `action=frame_check`, поле `frame` → `200 { check: FrameCheck }`

- [ ] **Step 1: Загрузить скилл `claude-api`** (проверить: картинка в сообщении, структурированный ответ `output_config.format` на Haiku 5.5 без размышлений, `stop_reason`).
- [ ] **Step 2: Тесты `frame-check.test.ts`**: `validateFrameCheck` — правильный ответ проходит; `summary` > 120 и `note` > 60 обрезаются; `cell` 0, 10, 2.5 → `null`; нет пункта `face` или лишний ключ → `FrameCheckError`; порядок пунктов приводится к light, background, face. `FRAME_CHECK_SYSTEM` содержит запрет говорить о внешности (слова «внешност», «тел», «одежд», «макияж») и «верхней трети». Мок отдаёт summary «Почти идеально! Убери кружку слева — и начинаем.» и пункты: light ok «Мягкий, с окна сбоку. Лицо не в тени.» cell 3; background не ok «Кружка в кадре слева внизу.» cell 7; face ok «Там, куда смотрят в Reels.» cell 2.
- [ ] **Step 3: Тесты `app-actions`**: не JPEG или > 150 000 байт → 400 `invalid`; пауза → 429 `paused`; потолок → 429 `cap_reached`; 13-я проверка за час → 429 `rate_limited`; проверяющий бросил `FrameCheckError` → 502 `check_failed`; удачная → 200, `check` по схеме, одна строка `usage_events` `llm_live`, кадр не попал ни в `locations`, ни в `messages`; без `frameChecker` в зависимостях → 501 `not_available`; `location_save` работает как раньше.
- [ ] **Step 4: Запустить — падают.**
- [ ] **Step 5: Реализовать `frame-check.ts`.** Схема — `summary` (строка), `checks` (массив объектов `key` enum, `ok` boolean, `note` строка, `cell` integer или null), всё обязательное, без лишних полей. `FRAME_CHECK_SYSTEM` — по-русски, по §7 дизайна: ты Эфи; кадр вертикального ролика с камеры ноутбука; оцени только свет на лице (тень, свет сзади, пересвет), фон (беспорядок, лишние предметы), положение лица (в верхней трети или нет; лица не видно — так и скажи); `cell` — клетка 3×3 (1–9, слева направо, сверху вниз), где то, о чём пункт, или null; `note` до 60 символов; `summary` — одна фраза до 120 символов, на «ты», в характере; запрет на внешность и на описание людей — дословно из Global Constraints. `frameCheckPrompt(tone)` — характер (`strict` / `friendly` / `sarcastic`, как `TONES` в `prompts.ts`) и просьба проверить кадр.
- [ ] **Step 6: Реализовать `frame-check-live.ts`** по образцу `content-live.ts`: модель `LIVE_MODEL`, без размышлений, `max_tokens` 600, `output_config.format` с `FRAME_CHECK_SCHEMA`, системный текст кэшируется, в сообщении — картинка `image/jpeg` base64 и `frameCheckPrompt(tone)`; `signal: AbortSignal.timeout(10_000)`; `refusal` / `max_tokens` / не JSON → `FrameCheckError`; ответ через `validateFrameCheck`; `usage` и `model` из ответа. `runtimeFrameChecker()` в `runtime.ts` — мок при `SERVICES_MODE=mock`, иначе живой (как `runtimeWriter`).
- [ ] **Step 7: Реализовать в `app-actions`.** `ActionDeps.frameChecker?: FrameChecker`; multipart: `action` — `location_save` или `frame_check`; для `frame_check`: проверка JPEG и размера → `checkLimits(store, profile, "paid", now)` (не ok → 429 с кодом) → `rateLimitHit(\`frame_check:${userId}\`, FRAME_CHECKS_PER_HOUR, 3600)` (false → 429 `rate_limited`) → `check(frame, profile.tone)` (`FrameCheckError` → 502 `check_failed`) → `recordLlmUsage(...)` → `json({ check })`. Кадр не логировать. `index.ts` — `frameChecker: runtimeFrameChecker()`.
- [ ] **Step 8: Запустить — проходят; весь Deno зелёный.**
- [ ] **Step 9: Commit** — `Studio: frame check action (Haiku, one frame, 12 per hour)`

---

### Task 6: Модель суфлёра и стор студии

**Files:**
- Create: `apps/web/src/features/studio/prompter.ts`, `apps/web/src/features/studio/prompter.test.ts`, `apps/web/src/features/studio/settings.ts`, `apps/web/src/features/studio/store.ts`, `apps/web/src/features/studio/store.test.ts`
- Modify: `apps/web/src/types/db.ts` (тип `FrameCheck` — как в задаче 5)

**Interfaces:**
- Consumes: `scriptWords`, `ScriptWords` (задача 2); `ScriptFull`, `TodayView` (`db.ts`); `markShot`, `fetchScript`, `useContent` (`content/store.ts`).
- Produces (`prompter.ts`, чистые функции):
  - константы `START_PACE = 2.6`, `MIN_PACE = 1.5`, `MAX_PACE = 4.5`, `HANGOVER_S = 0.35`, `END_SILENCE_S = 2`, `NUDGE = 1.1`, `MIN_MULT = 0.7`, `MAX_MULT = 1.5`, `BACK_GRACE_WORDS = 3`
  - `interface PrompterState { word: number; acc: number; pace: number; speakingS: number; quietS: number; anchor: { word: number; speakingS: number } | null; clearedStep: number }` — `word` от 0 до `total` (`total` — все слова прочитаны)
  - `initPrompter(mult: number): PrompterState`
  - `tick(s: PrompterState, dt: number, speaking: boolean, steps: number[], total: number): PrompterState`
  - `realign(s: PrompterState, word: number, mark: { speakingS: number }, steps: number[], total: number): PrompterState`
  - `nudge(s: PrompterState, mult: number, dir: 1 | -1): { s: PrompterState; mult: number }`
  - `currentStep(s: PrompterState, steps: number[]): number`, `heldStep(s: PrompterState, steps: number[]): number` (−1 — не стоит)
  - `goToStep(s: PrompterState, k: number, steps: number[], total: number): PrompterState`, `nextStep(...)`, `backStep(...)` (те же параметры)
  - `isTakeOver(s: PrompterState, total: number): boolean`
- Produces (`settings.ts`): `interface StudioSettings { zones: boolean; glow: boolean; phoneSide: "left" | "right"; camera: boolean; mic: boolean; mult: number }`, `DEFAULT_STUDIO_SETTINGS` (`false, false, "right", true, true, 1`), `loadStudioSettings(): StudioSettings`, `saveStudioSettings(s: StudioSettings): void` (ключ `lefiria.studio`; битое значение → умолчания)
- Produces (`store.ts`, zustand `useStudio`):
  - состояние: `open`, `phase: "check" | "prompt" | "done"`, `settings`, `script: ScriptFull | null`, `w: ScriptWords`, `p: PrompterState`, `paused`, `take`, `takeStartedAt`, `stepMs: number[]`, `result: { take: number; totalMs: number; stepMs: number[] } | null`, `seq`, `lastSeq`, `check: { state: "idle" | "running" | "done" | "failed"; result: FrameCheck | null }`, `noise: number | null`, `micBlocked` (лимит съёмки хранится в `useVoice.shootLimited`, задача 7)
  - действия: `openFor(script: ScriptFull, now: number)`, `close()`, `setSetting<K extends keyof StudioSettings>(k: K, v: StudioSettings[K])`, `startTake(now: number)`, `frame(dt: number, level: number, now: number)`, `phraseMark(): { seq: number; speakingS: number }`, `applyPosition(word: number, mark: { seq: number; speakingS: number })`, `wordIndex(): number`, `command(name: "next" | "back" | "stop" | "shot" | "again", now: number)`, `togglePause()`, `nudge(dir: 1 | -1)`, `finishTake(now: number)`, `againTake(now: number)`, `nextScript(): Promise<void>`, `setCheck(c)`, `setNoise(n: number)`
  - `speakThreshold(noise: number | null): number` — `noise === null ? 0.15 : Math.max(0.12, noise * 2)` (шкала `readLevel`: `min(1, rms × 6)`; начальные значения, подстроить на e2e-фразе и настоящем ноутбуке)

- [ ] **Step 1: Тесты `prompter.test.ts`** (шаги сценария из прототипа: `steps = [0, 11, 19, 27, 36]`, `total = 43`):
  - `initPrompter(1).pace === 2.6`; `initPrompter(1.5).pace === 3.9`.
  - 1 с речи → `word === 2`; затем 0,3 с тишины → ещё движется; ещё 0,1 с → дальше не движется (0,35 с задержки).
  - `realign(s, 16, { speakingS: x }, …)` при `s.speakingS = x + 1` и темпе 2,6 → `word === 18`; `acc === 0`.
  - темп: якорь (10 слов при 4 с), новая сверка 22 при 8 с → измерено 3 слова/с → `pace = 0.7·старый + 0.3·3`; измерение меньше 3 слов или 1,5 с — темп не меняется; темп всегда в 1,5–4,5.
  - `nudge(s, 1, 1)` → `mult 1.1`, `pace × 1.1`; `nudge` 10 раз → `mult 1.5`; вниз → не меньше 0,7.
  - `backStep`: `word 14` (шаг 1, 3 слова от начала) → 11; `word 12` → 0; `word 2` → 0.
  - `nextStep`: `word 12` → 19; на последнем шаге → `total`.
  - шаги с битом без слов `steps = [0, 4, 4, 9]` (`total 12`): `tick` останавливается на `word 4` и `heldStep === 1`; `nextStep` → `word 4`, `heldStep === -1`, `currentStep === 2`, движение продолжается; `realign` на 6 снимает удержание; `backStep` с `word 4` после снятия → шаг 1.
  - сценарий, где все биты без слов: `steps = [0, 5, 5, 5, 5]`, `total 9` — стоит на каждом бите, «дальше» трижды, затем слова призыва.
  - `isTakeOver`: `word === total` и тишина ≥ 2 с → true; `word === total − 1` → false; тишина 1,9 с → false.
- [ ] **Step 2: Тесты `store.test.ts`**: `openFor` с `settings.camera = true` → `phase "check"`, `take 1`; с выключенной камерой → `"prompt"`; `setSetting` сохраняет в `localStorage` и `loadStudioSettings` возвращает то же; битый JSON → умолчания; `applyPosition` с `seq` 2, потом с `seq` 1 → второй не применён; `command("shot")` → `phase "done"`, `result.take === 1`, вызван `markShot(id)`, если сценарий не `shot`; `againTake` → `take 2`, `word 0`, `phase "prompt"`; `command("stop")` → `paused`; `frame` с `mic = false` и не на паузе → слова идут без звука; на паузе — стоят; `frame` после конца слов и 2 с тишины → `phase "done"`; `stepMs` копит время текущего шага; `nextScript` открывает первый неснятый сценарий дня из `useContent.today` (темы, потом `extra`), `take 1`, `phase "prompt"` без проверки кадра; если все сняты — ничего не открывает; `close()` сбрасывает всё, кроме `settings`.
- [ ] **Step 3: Запустить — падают.** Run: `pnpm --filter web exec vitest run src/features/studio` — Expected: FAIL.
- [ ] **Step 4: Реализовать `prompter.ts`, `settings.ts`, `store.ts`.** Поведение — по тестам и §4–§6 дизайна. `tick`: «движется», если говорит или `quietS < HANGOVER_S`; `acc += dt·pace`, целые слова прибавляются к `word`, но не дальше удерживаемого шага без слов (`steps[k] === steps[k+1]`, `k > clearedStep`) и не дальше `total`; `speakingS` растёт, пока движется. `goToStep(k)`: `word = steps[k]` (или `total` за последним), `clearedStep = k − 1`, `acc = 0`. `realign`: `word` + слова за речь после метки, `clearedStep` — до последнего шага без слов, у которого начало меньше нового `word`. `command`: `next` → `nextStep` (на паузе — снять паузу); `back` → `backStep`; `stop` → пауза; `shot` → `finishTake`; `again` → `againTake` (в `phase "done"` тоже); в `phase "done"` `next` → `nextScript`.
- [ ] **Step 5: Запустить — проходят; `pnpm typecheck` зелёный.**
- [ ] **Step 6: Commit** — `Studio: prompter model and studio store`

---

### Task 7: Голос в студии — API, ход, «тихий» сеанс, контроллер

**Files:**
- Modify: `apps/web/src/shared/lib/api.ts`, `apps/web/src/features/conversation/turn.ts`, `apps/web/src/features/voice/session.ts`, `apps/web/src/features/voice/controller.ts`, `apps/web/src/i18n/ru.json`
- Test: `apps/web/src/features/voice/session.test.ts`, `apps/web/src/features/conversation/turn.test.ts` (создать, если нет), `apps/web/src/shared/lib/api.test.ts` (если есть)

**Interfaces:**
- Consumes: `useStudio` (задача 6): `open`, `phraseMark()`, `applyPosition()`, `wordIndex()`, `command()`, `limited`.
- Produces:
  - `api.ts`: `voiceTurn` принимает `pos?: number | null` (поле `pos` в форме только при `mode === "shoot"` и не `null`); событие `{ type: "position"; data: { word: number } }`; команда `"again"`; `frameCheckAction(frame: Blob, token: string | null): Promise<FrameCheck>` (multipart `action=frame_check`, `frame`); ошибки — как у `saveLocationAction`
  - `turn.ts`: `TurnRequest` + `pos?: number | null`, `onPosition?: (word: number) => void`, `onCommand?: (name: "next" | "back" | "stop" | "shot" | "again") => boolean`; `TurnOutcome` + `shootLimit: boolean`
  - `session.ts`: `SessionDeps` + `isQuiet(): boolean`, `sendQuiet(audio: Float32Array): Promise<TurnResult>`
  - `controller.ts`: `SHOOT_TAIL_SECONDS = 5`, `micLevel(): number`, `useVoice` + `shootLimited: boolean`

- [ ] **Step 1: Тесты `session.test.ts`**: при `isQuiet() === true` фраза из VAD уходит в `sendQuiet`, `runTurn` не вызывается, статус остаётся `listening`, VAD не ставится на паузу; вторая фраза уходит, пока первая ещё ждёт ответа; `sendQuiet` вернул `unauthorized` → сеанс остановлен и вызван `onUnauthorized`; таймер автопаузы (F-18) перезапускается на каждой фразе; при `isQuiet() === false` всё как раньше.
- [ ] **Step 2: Тесты `turn.ts`**: событие `position` вызывает `onPosition(16)`; `command` при `onCommand`, вернувшем `true`, не трогает `useContent`; без `onCommand` `again` переводит телефонный суфлёр на шаг 0; ошибка `limit_shoot` → `shootLimit: true`, `limit: false`, в разговоре нет ошибки; `done` в `mode: "shoot"` с `voice_seconds_left: 0` → `shootLimit: true`, `limit: false`.
- [ ] **Step 3: Запустить — падают.**
- [ ] **Step 4: Реализовать `api.ts`, `turn.ts`, `session.ts`.** В `session.onSpeechEnd`: статус `listening`, не рация, `isQuiet()` → перезапустить таймер автопаузы и `void deps.sendQuiet(audio).then(...)` (только `unauthorized` что-то меняет); иначе — как раньше.
- [ ] **Step 5: Реализовать `controller.ts`.**
  - `isQuiet: () => useStage.getState().scene === "shoot"`.
  - `sendQuiet(samples)`: если `useVoice.shootLimited` — сразу `{ limit: false, unauthorized: false }`, без сети; хвост — последние `SHOOT_TAIL_SECONDS × 16000` отсчётов; если студия открыта — `mark = phraseMark()`, `pos = wordIndex()`, `onPosition: (w) => applyPosition(w, mark)`, `onCommand: (n) => { command(n, Date.now()); return true; }`; иначе (телефон) — без `pos` и колбэков; `mode: "shoot"`, `scriptId`, без кадра. `shootLimit` → `useVoice.setState({ shootLimited: true })`, а на телефоне ещё тост `toast.shoot_limit`. Возвращает `{ limit: false, unauthorized }`.
  - При переходе сцены в `shoot` (`useStage.subscribe`) — `shootLimited: false`.
  - `onPause`: камеру гасить, только если студия не открыта.
  - `announceJob`: в сцене `shoot` — сразу текстовый ход, без `session.speak`.
  - `micLevel()`: `readLevel(audio.mic, levelBuf)` при открытом микрофоне в `listening` / `recording`, иначе 0.
  - Ключ `toast.shoot_limit`: «Голосовые команды на сегодня закончились — листай клавишами».
- [ ] **Step 6: Запустить — проходят; весь Vitest и `pnpm typecheck` зелёные** (`pnpm --filter web test`).
- [ ] **Step 7: Commit** — `Studio: quiet voice session in shoot mode, position and shoot limit on the client`

---

### Task 8: Экран студии

**Files:**
- Create: `apps/web/src/features/studio/StudioScreen.tsx`, `apps/web/src/features/studio/PrompterView.tsx`, `apps/web/src/features/studio/Mirror.tsx`, `apps/web/src/features/studio/useStudioLoop.ts`, `apps/web/src/features/studio/studio.test.tsx`
- Modify: `apps/web/src/app/AppShell.tsx`, `apps/web/src/features/voice/controller.ts` (`onMicError`), `apps/web/src/index.css` (класс подсветки, маска суфлёра), `apps/web/src/i18n/ru.json`

**Interfaces:**
- Consumes: `useStudio`, `StudioSettings` (задача 6); `session`, `micLevel`, `setWalkie` (`controller.ts`); `useCamera`, `startCamera`, `stopCamera` (`camera.ts`); `useContent.script`, `useContent.today`; `useStage.setScene`.
- Produces: `StudioScreen()` — весь экран студии; `useStudioLoop()` — цикл `requestAnimationFrame`, `frame(dt, micLevel(), now)`; в `AppShell` при `desktop && scene === "shoot" && script` вместо трёх колонок рисуется `StudioScreen` (сцена `shoot` без сценария — как сейчас).

- [ ] **Step 1: Тесты `studio.test.tsx`** (jsdom, `useStudio` и голос подменены):
  - шапка: «Студия · снимаем сегодня {{done}} из {{total}}», переключатели «Зоны Reels», «Подсветка лица», «Телефон: справа» / «Телефон: слева», «Камера», «Микрофон» с `aria-pressed`, «Проверить кадр», «Во весь экран», «Выйти»;
  - «Телефон: справа» — суфлёр справа, зеркало слева (порядок в DOM / `order`); «слева» — наоборот;
  - «Зоны Reels» включает слой `data-testid="reels-zones"` с меткой «здесь кнопки Reels — важное держи выше»; «Подсветка лица» добавляет класс `studio-glow` корню;
  - суфлёр: прочитанные слова с классом `read`, текущее — `current`, метки шагов («ХУК», «ПРИЗЫВ»), строка «в кадре»; полоса шагов — текущий сегмент `data-state="current"`;
  - строка состояния: «Говори — текст пойдёт за тобой» / «Пауза» / «Микрофон выключен — текст идёт сам» / «Голосовые команды на сегодня закончились — листай клавишами»; рядом «Эфи молчит, пока идёт дубль» и «пробел — пауза · ← → шаги · ↑ ↓ темп»;
  - клавиши: → и PageDown — `command("next")`, ← и PageUp — `command("back")`, пробел — `togglePause()`, ↑/↓ — `nudge(±1)`, Esc — пауза; в поле ввода клавиши не перехватываются;
  - «Выйти» → сцена `today`, `close()`, камера выключена, `setWalkie` вернул значение из профиля, Wake Lock отпущен, `document.exitFullscreen` вызван, если был полный экран;
  - нет доступа к микрофону (`onMicError` с `NotAllowedError`) → `settings.mic` выключен, видно пояснение «Нет доступа к микрофону — текст идёт сам», текст идёт;
  - окно уже 1024 px при открытой студии → телефонная сцена `shoot` с тем же сценарием, `close()` вызван.
- [ ] **Step 2: Запустить — падают.**
- [ ] **Step 3: Реализовать.**
  - Раскладка — по прототипу, экран «А · Суфлёр крупно» и §2 дизайна: тёмная карточка суфлёра (токены §11.8), колонка зеркала до 430 px; всё без прокрутки от 1024×640.
  - `PrompterView`: поток всех шагов; метка шага капслоком, строка «в кадре» (🎬, приглушённо), слова; линия чтения на 38 % с ромбом цвета акцента; текущее слово подчёркнуто (4 px, отступ 8 px); маска сверху 18 % и снизу 28 %; сдвиг `transform` 0,45 с, при `prefers-reduced-motion` — без анимации; шрифт `clamp(34px, 3.6vw, 64px)`, межстрочный 1,28; шаг без слов, на котором суфлёр стоит, — строка «в кадре» крупно.
  - `Mirror`: видимый `<video>` с `srcObject = useCamera.stream`, `scaleX(-1)`, `object-fit: cover`, рамка телефона; «Зеркало · не записывается», пояснение «Так ты выглядишь в кадре 9:16. Это камера ноутбука, снимает телефон — ракурс чуть другой.», «дубль {{n}}»; камера выключена или нет доступа — «Камера выключена» и кнопка «Включить»; слой зон Reels — колонка иконок справа и нижние 24 % по прототипу.
  - Подсветка: класс `studio-glow` — `box-shadow: inset 0 0 0 16px #fff8ef, inset 0 0 40px 18px rgba(255,246,232,.75)` поверх всего экрана, `pointer-events: none`.
  - При открытии студии: `openFor(script)`, `setWalkie(false)` (вернуть из профиля при закрытии), камера по `settings.camera`, микрофон: `session.press()` если `settings.mic` и сеанс не активен; Wake Lock (`navigator.wakeLock?.request("screen")`, ошибки молча); полный экран — `document.documentElement.requestFullscreen()` по кнопке.
  - `useStudioLoop`: `requestAnimationFrame`, `dt` ≤ 0,1 с, `frame(dt, micLevel(), Date.now())` (во всём сторе одни часы — `Date.now()`); внутри стора `speaking` = `!paused && level > speakThreshold(noise)` при включённом и доступном микрофоне, иначе `!paused`.
  - `onMicError` в `controller.ts`: если студия открыта — `setSetting("mic", false)` и `micBlocked: true` (пояснение «Нет доступа к микрофону — текст идёт сам»).
  - Строка «Голосовые команды на сегодня закончились — листай клавишами» — по `useVoice.shootLimited`.
  - Клавиши студии — в `AppShell` (ветка `desktop && scene === "shoot"` перед общими): как в тесте.
  - Ключи `studio.*` в `ru.json` — все строки выше.
- [ ] **Step 4: Запустить — проходят; весь Vitest и `pnpm typecheck` зелёные.**
- [ ] **Step 5: Посмотреть глазами.** Мок-API + `pnpm dev` (`.claude/launch.json`, конфигурации `mock-api` и `web`), Playwright-скриншот 1440×900 и 1024×640 (dsf 1) и сравнить с прототипом; поправить вёрстку.
- [ ] **Step 6: Commit** — `Studio: full-screen studio on the laptop (prompter, mirror, toggles, keys)`

---

### Task 9: «Проверь кадр» и «Дубль снят»

**Files:**
- Create: `apps/web/src/features/studio/FrameCheckView.tsx`, `apps/web/src/features/studio/TakeDoneView.tsx`, `apps/web/src/features/studio/frameCheck.ts`, `apps/web/src/features/studio/views.test.tsx`
- Modify: `apps/web/src/features/camera/camera.ts` (`captureFrame`), `apps/web/src/features/studio/StudioScreen.tsx`, `apps/web/src/i18n/ru.json`
- Test: `apps/web/src/features/camera/camera.test.ts` (если есть, иначе в `views.test.tsx`)

**Interfaces:**
- Consumes: `frameCheckAction` (задача 7), `useStudio` (`check`, `setCheck`, `setNoise`, `startTake`, `result`, `againTake`, `nextScript`), `micLevel`.
- Produces:
  - `captureFrame(opts?: { aspect?: number }): Promise<Blob | null>` — при `aspect` кадр обрезается по центру до `ширина/высота = aspect` до масштабирования (длинная сторона ≤ 768, качество 0,7, ≤ 150 КБ)
  - `runFrameCheck(): Promise<void>` (`frameCheck.ts`) — параллельно: кадр `captureFrame({ aspect: 9 / 16 })` → `frameCheckAction`; ~2 с `micLevel()` → среднее в `setNoise`; итог в `setCheck`
  - `QUIET_LEVEL = 0.06` — «Тихо», если шум ниже

- [ ] **Step 1: Тесты `views.test.tsx`**:
  - «Проверь кадр» с ответом-заглушкой: фраза Эфи; строки «Свет», «Фон», «Лицо в верхней трети» с ✓ / ! и пояснениями; «Тихо» с полосой уровня («Шумно — закрой окно или выключи технику» при шуме ≥ 0,06); метки на зеркале в центре клеток 3, 7, 2 (`data-cell`), зелёная для ok, цвета предупреждения для не ok; правая колонка — три совета и «Кадры не сохраняются. Эфи смотрит один кадр с камеры ноутбука.»;
  - «Начать дубль» доступна, пока проверка идёт и после сбоя; сбой → «Не получилось проверить» и «Ещё раз»; «Ещё раз» запускает проверку снова; 429 `rate_limited` → «Проверок на этот час хватит — попробуй позже»;
  - нет камеры (`useCamera.error` = `denied`) → «Проверь кадр» не показывается, сразу суфлёр;
  - «Дубль снят»: «Дубль {{n}} снят · m:ss», строка на каждый шаг с временем и полосой длины, «Следующий: «{{title}}» →», «Ещё дубль», «Сценарий отмечен «снят». Ролик остался на телефоне — Lefiria видео не хранит»; все сняты → «Все сценарии дня сняты» и «В план дня» (сцена `today`, студия закрыта);
  - `captureFrame({ aspect: 9/16 })` с кадром 1280×720 рисует источник `(640 − 202,5, 0, 405, 720)` и выходит 432×768 (холст подменён).
- [ ] **Step 2: Запустить — падают.**
- [ ] **Step 3: Реализовать** по прототипу (экраны «Проверь кадр» и «Дубль снят») и §6–§7 дизайна; при входе в студию с включённой и доступной камерой — `phase "check"` и сразу `runFrameCheck()`; кнопка «Проверить кадр» в шапке открывает экран и запускает проверку.
- [ ] **Step 4: Запустить — проходят; весь Vitest и `pnpm typecheck` зелёные.**
- [ ] **Step 5: Commit** — `Studio: frame check and take done screens`

---

### Task 10: e2e и мок-API

**Files:**
- Modify: `scripts/dev-mock-api.mjs`, `apps/web/e2e/content.spec.ts`
- Create: `apps/web/e2e/studio.spec.ts`

**Interfaces:**
- Consumes: `SH.alignPhrase`, `SH.matchCommand` (`_shared/shoot.ts`), `scriptWords`, `normalizeWord` (`_shared/script-words.ts`), `createMockFrameChecker` — значения мока (задача 5).

- [ ] **Step 1: Мок-API.** Ветка `mode=shoot`: если есть `pos` и `script_id` — сверка `alignPhrase` по словам сохранённого сценария → `position`; иначе команда (с `again`); счётчик секунд съёмки (1200) отдельно от голоса, `limit_shoot` и `voice_seconds_left` — остаток съёмки; в `turns` писать `pos` и `position`. Multipart `app-actions` `action=frame_check` → `{ check: <значения мока задачи 5> }`. Мок-сценарии — с `show`.
- [ ] **Step 2: `content.spec.ts`.** Тест суфлёра F-42/F-43 — в окне телефона (`page.setViewportSize({ width: 390, height: 844 })` до входа), поведение то же.
- [ ] **Step 3: `studio.spec.ts`** (1440×900):
  - «Начать съёмку» → «Проверь кадр» с фразой мока и тремя метками → «Начать дубль» → суфлёр, «дубль 1»;
  - мок «слышит» «ставлю чайник и открываю шторы» (`/dev/transcript`), волна включена → текущее слово уходит дальше начала второго шага; в `/dev/turns` есть ход `mode: "shoot"` с `pos` и без кадра; в разговоре не добавилось реплик;
  - «снято» голосом → «Дубль 1 снят» → «Ещё дубль» → «дубль 2»;
  - → до конца (несколько нажатий) → «Дубль снят»;
  - 1024×640: у страницы нет прокрутки (`document.documentElement.scrollHeight <= innerHeight`).
- [ ] **Step 4: Запустить.** Run: `pnpm e2e` — Expected: все тесты PASS (если Chromium в контейнере не стартует с поддельным микрофоном — записать в отчёт и прогнать хотя бы `studio.spec.ts` без голосовой части).
- [ ] **Step 5: Commit** — `Studio: e2e and mock API`

---

### Task 11: ТЗ, политика, отчёт, полный прогон

**Files:**
- Modify: `docs/SPEC.md` (F-35, F-42, F-43, новые F-42a, F-42b; §8 `beats`; §9.3; §9.5; §10.4; §11.2; §11.4; §13 текст сценария), `apps/landing/src/pages/privacy.md`, `CLAUDE.md`
- Create: `docs/stages/laptop-studio.md`

- [ ] **Step 1: ТЗ** — по §10 дизайна; в §8 `beats jsonb -- [{label, show, text}]`; в §13 строка шага `N. подпись: слова` и `В кадре: …`.
- [ ] **Step 2: Политика.** Строка о кадрах: «Кадр уходит модели вместе с твоей фразой, а в студии на ноутбуке — один кадр для «Проверь кадр»; кадры не сохраняются ни в базе, ни в истории разговора…» (исключение про фото места оставить); `updated` — дата дня выкладки. `pnpm --filter landing build` — зелёный.
- [ ] **Step 3: Полный прогон.** `pnpm test:all` (tsc, Vitest, pgTAP, Deno) и `pnpm e2e` — вывод в файл, прочитать хвост. Expected: всё зелёное.
- [ ] **Step 4: Отчёт `docs/stages/laptop-studio.md`** — по образцу `docs/stages/smarter-efi.md`: что сделано, критерии (из «Проверка» дизайна) с итогом, решения исполнителя, `TODO(spec)`, что ждёт владельца (миграция 0018, функции `voice-turn` и `app-actions`, слияние в `main`; ручная проверка на ноутбуке; живая проверка кадра — только по просьбе).
- [ ] **Step 5: `CLAUDE.md`** — запись в «Состояние» на 05.12.2026 (студия сделана и проверена локально, что ждёт владельца).
- [ ] **Step 6: Commit и push** — `Studio: spec, privacy, report` → `git push -u origin claude/intelligent-franklin-i5s02i`.
