# Умнее Эфи — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Эфи не повторяется, помнит факты по просьбе и последние дни разговора, бережна к мамам (кормление, тяжёлое состояние); строка-подсказка «запомни», команда основателя `/announce`.

**Architecture:** новая инструкция в `prompts.ts`; факты и сводки дней приходят в блок состояния из уже существующего параллельного запроса контекста `voice-turn`; инструменты `remember` / `forget` в новом `memory-tools.ts`; сводки пишет новый шаг `jobs-tick` одним вызовом Haiku за ночь; новая таблица `day_summaries` под RLS.

**Tech Stack:** Deno (Supabase Edge Functions), TypeScript strict, Postgres + pgTAP, React 18 + react-query + zustand, Vitest, Anthropic SDK (`npm:@anthropic-ai/sdk@1`).

**Spec:** `docs/superpowers/specs/2026-12-05-smarter-efi-design.md`

## Global Constraints

- Автотесты только в `SERVICES_MODE=mock`; живые прогоны (`eval:talk`, `eval:models`, `eval:safety`, `smoke:live`) — только по прямой просьбе владельца.
- Схема БД — только новой миграцией `supabase/migrations/20261205000016_day_summaries.sql`; новая таблица — с RLS и pgTAP-тестом.
- TypeScript strict, без `any`; все строки UI — ключи в `apps/web/src/i18n/ru.json`.
- До первого токена ответа — ни одного нового запроса в базу: всё новое читается в `contextP` (`voice-turn/handler.ts`).
- Тексты правил безопасности рациона в `RULES` сохраняются по смыслу; тесты безопасности остаются зелёными.
- Связка перед инструментом остаётся обязательной (N-1); id вслух не произносятся.
- Перед кодом с Claude API (задача 5) загрузить скилл `claude-api`.
- Deno — из `supabase/functions`; в этом контейнере `deno test --no-check` (6 старых ошибок типов под Deno 2.9.8), pgTAP — `runuser -u postgres -- env HOME=/tmp TMPDIR=/tmp /opt/node22/bin/node scripts/local-db/run.mjs`.
- Коммиты: автор `zhanxdani <103193228+zhanxdani@users.noreply.github.com>`, ветка `claude/intelligent-franklin-i5s02i`; в `main` и в живую базу — только с согласия владельца.

## Review Focus

- Блогер в поясе, далёком от UTC (`America/New_York`, `Asia/Almaty`): сводка берёт именно его вчерашние местные сутки. Тест — задача 5.
- «Запомни» с текстом в кавычках, с переводами строк или длиннее 200 символов: текст чистится, длинный отклоняется понятной ошибкой для модели, без ошибки базы. Тест — задача 4.
- `forget` по id, который уже удалён в настройках (старый id в истории): «Такой записи нет», ход не падает. Тест — задача 4.
- Модель сводки отказала, вернула пусто или больше 600 символов: ничего не сохраняется или текст обрезан по предложению; расход записан. Тест — задача 5.
- Запрос фактов в клиенте упал (нет сети): под сценой обычная строка, ничего не ломается. Тест — задача 6.

---

### Task 1: Новая инструкция и разные строки «готово»

**Files:**
- Modify: `supabase/functions/_shared/prompts.ts`
- Modify: `supabase/functions/_shared/content-service.ts:269-274` (`jobDoneLine`)
- Create: `supabase/functions/_shared/prompts.test.ts`
- Test: `supabase/functions/_shared/content.test.ts`

**Interfaces:**
- Produces: `systemPrompt(tone: Tone): string` (сигнатура прежняя); `jobDoneLine(job: JobRow): string` — вариант выбирается `job.id % n`.

- [ ] **Step 1: Write the failing tests** (`prompts.test.ts`, `content.test.ts`)

```ts
Deno.test("the prompt dictates no stock phrases", () => {
  const p = systemPrompt("friendly");
  for (const s of ["Сейчас посчитаю.", "Записываю.", "Открываю.", "воду, чай или овощи"]) assert(!p.includes(s), s);
  for (const s of ["Кто ты", "Живая речь", "Просто поговорить", "Память"]) assertStringIncludes(p, s);
  assertStringIncludes(p, "1200 ккал для женщин"); // §10.3 stays
});
Deno.test("jobDoneLine varies by job id", () => {
  const lines = new Set([1, 2, 3].map((id) => jobDoneLine({ ...doneScriptJob, id })));
  assert(lines.size >= 2);
});
```

- [ ] **Step 2: Run, expect FAIL** — `cd supabase/functions && deno test --no-check _shared/prompts.test.ts _shared/content.test.ts`

- [ ] **Step 3: Rewrite `RULES`** по §1 дизайна: убрать готовые фразы (связка обязательна, «своими словами, каждый раз другую»), «лёгкую замену, каждый раз разную»; добавить блоки «Кто ты», «Живая речь» (со списком штампов: «Отличный вопрос», «Конечно!», «Давай разберёмся», «Я здесь, чтобы помочь», «Не стесняйся»), «Просто поговорить», «Память» (`remember` только по просьбе блогера — «запомни», «имей в виду», «учти на будущее»; голосом не предлагать; что не запоминать — список анти-целей дизайна; `forget` с `kind` и id из блока состояния; забытое не использовать, даже если оно в истории), правило тяжёлого состояния (бережно, без задач и шуток, врач или близкие, 112 при угрозе жизни), кормление грудью в список §10.3. `jobDoneLine` — по 2–3 варианта на случай.

- [ ] **Step 4: Run, expect PASS** — та же команда, плюс `deno test --no-check voice-turn/` (тексты моков не зависят от промпта).

- [ ] **Step 5: Commit** — `git commit -m "Efi prompt: own words, who she is, just talking, memory rules"`

### Task 2: Безопасность — кормление и тяжёлое состояние

**Files:**
- Modify: `supabase/functions/_shared/safety.ts`
- Modify: `supabase/functions/_shared/claude.ts` (мок-правило `pause_coaching`: добавить `грудью`)
- Test: `supabase/functions/_shared/safety.test.ts`

**Interfaces:**
- Produces: `RISKS` с `"breastfeeding"`, `RISK_LABEL.breastfeeding = "кормление грудью"`; `detectCrisis(text: string): boolean`; `CRISIS_WINDOW_MS = 2 * 3600_000`; `crisisActive(history: MessageRow[], current: string, now: Date): boolean` — `current` совпал или совпала реплика блогера из `history` с `created_at >= now − CRISIS_WINDOW_MS`.
- Consumes: `MessageRow.created_at` (задача 3; до неё — поле в типе добавить здесь же).

- [ ] **Step 1: Write the failing tests**

```ts
for (const t of ["я кормлю грудью", "мы на ГВ", "грудное вскармливание", "я кормящая мама"]) assertEquals(detectRisk(t), "breastfeeding");
for (const t of ["не хочу жить", "хочу навредить себе", "боюсь, что наврежу ребёнку", "лучше бы меня не было"]) assert(detectCrisis(t), t);
for (const t of ["устала", "не выспалась", "этот ролик меня убивает", "умираю как хочу спать"]) assert(!detectCrisis(t), t);
const now = new Date("2026-12-05T10:00:00Z");
const h = (min: number, text: string): MessageRow => ({ id: min, role: "user", text, created_at: new Date(now.getTime() - min * 60_000).toISOString() });
assert(crisisActive([h(90, "не хочу жить")], "ладно, давай темы", now));
assert(!crisisActive([h(130, "не хочу жить")], "ладно, давай темы", now));
```

- [ ] **Step 2: Run, expect FAIL** — `deno test --no-check _shared/safety.test.ts`
- [ ] **Step 3: Implement** — регулярки на исполнителе; ложные срабатывания из теста не должны ловиться.
- [ ] **Step 4: Run, expect PASS** — `deno test --no-check _shared/ voice-turn/`
- [ ] **Step 5: Commit** — `git commit -m "Safety: breastfeeding means neutral logging; crisis detection"`

### Task 3: Таблица `day_summaries` и хранилище

**Files:**
- Create: `supabase/migrations/20261205000016_day_summaries.sql`, `supabase/tests/day_summaries.test.sql`
- Modify: `supabase/functions/_shared/types.ts`, `store.ts`, `store-supabase.ts`, `testing.ts`
- Test: `supabase/functions/_shared/store-memory.test.ts` (новый, проверяет `MemoryStore`)

**Interfaces:**
- Produces (types): `MemoryFact { id: number; text: string }`, `DaySummary { id: number; day: string; text: string }`, `MessageRow.created_at: string`.
- Produces (Store):
  - `memoryFacts(userId): Promise<MemoryFact[]>` (было `string[]`), по `id`
  - `addMemoryFact(userId, text): Promise<"added" | "duplicate" | "full">` — повтор без учёта регистра и пробелов по краям; 50 строк или код `23514` от триггера — `"full"`
  - `deleteMemoryFact(userId, id): Promise<boolean>`
  - `daySummaries(userId, sinceDay: string, limit: number): Promise<DaySummary[]>` — `day >= sinceDay`, новые первыми
  - `hasDaySummary(userId, day): Promise<boolean>`, `saveDaySummary(userId, day, text): Promise<void>` (`on conflict do nothing`), `deleteDaySummary(userId, id): Promise<boolean>`
  - `summaryCandidates(sinceIso): Promise<{ id: string; timezone: string }[]>` — `status = 'active'` и `last_seen_at >= sinceIso`
  - `messagesBetween(userId, fromIso, toIso, limit): Promise<MessageRow[]>` — старые первыми, последние `limit`
  - `announceRecipients(): Promise<{ id: string; telegram_id: number }[]>` — `status = 'active'` и `bot_blocked = false`
  - `recentMessages` выбирает и `created_at`.
- `MemoryStore`: `facts: Map<string, MemoryFact[]>`, `summaries: (DaySummary & { user_id: string })[]`; старый тест `voice-turn/handler.test.ts:119` переписать на объекты.

- [ ] **Step 1: Write the failing pgTAP test** по образцу `memory_facts.test.sql`: A видит только свои сводки; вставка и правка клиентом — `42501`; A не удаляет сводку B, удаляет свою; anon — `42501`; вторая сводка того же дня — `23505`; 601 символ — `23514`.
- [ ] **Step 2: Run, expect FAIL** — pgTAP-команда из Global Constraints.
- [ ] **Step 3: Write the migration**: таблица как в §3 дизайна, индекс `(user_id, day desc)`, `enable row level security`, `grant select, delete ... to authenticated`, политики `day_summaries_select` / `day_summaries_delete` по `user_id = auth.uid()`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Write failing `MemoryStore` tests** — `addMemoryFact` даёт `added` / `duplicate` («Не ест глютен » после «не ест глютен») / `full` на 51-м; `deleteMemoryFact` чужого — `false`; `daySummaries` с `sinceDay` и `limit` — новые первыми; `messagesBetween` — границы `[from, to)`.
- [ ] **Step 6: Implement** Store-методы в обеих реализациях и тип `MessageRow.created_at`.
- [ ] **Step 7: Run** — `deno test --no-check _shared/ voice-turn/ jobs-tick/ bot-webhook/` — PASS.
- [ ] **Step 8: Commit** — `git commit -m "day_summaries table (RLS, pgTAP) and memory store methods"`

### Task 4: `remember` / `forget`, блок состояния, контекст `voice-turn`

**Files:**
- Create: `supabase/functions/_shared/memory-tools.ts`, `supabase/functions/_shared/memory-tools.test.ts`, `supabase/functions/_shared/day-summary.ts` (константы)
- Modify: `supabase/functions/_shared/tools.ts`, `prompts.ts` (`StateInput`, `stateBlock`), `claude.ts` (мок-правила), `voice-turn/handler.ts`
- Test: `supabase/functions/voice-turn/memory.test.ts` (новый), `_shared/prompts.test.ts`

**Interfaces:**
- Consumes: задача 2 (`crisisActive`), задача 3 (Store, типы).
- Produces:
  - `MEMORY_TOOLS: Set<string>`, `MEMORY_TOOL_DEFS: ToolDef[]`, `runMemoryTool(name: string, input: unknown, state: ToolState, ctx: { store: Store; userId: string }): Promise<ToolOutcome>`
  - `remember` вход `{ text: string }` (только это поле): пробелы схлопнуть, кавычки по краям снять, 3–200 символов; `state.crisis` — ошибка «Сейчас не запоминаем.»; результаты: «Запомнила: «…».», «Это уже есть в памяти.», «Память полна (50 фактов): предложи блогеру удалить лишнее в настройках.»
  - `forget` вход `{ kind: "fact" | "day"; id: integer > 0 }`: «Забыла.» / ошибка «Такой записи нет.»
  - `ToolState.crisis?: boolean`
  - `StateInput.facts: MemoryFact[]`, `StateInput.summaries?: DaySummary[]`, `StateInput.crisis?: boolean`; `summaryLabel(day: string, today: string): string` — «вчера», «позавчера», иначе «среда, 4 декабря».
  - `HISTORY_LIMIT = 20`; новый файл `_shared/day-summary.ts` пока только с константами `SUMMARIES_IN_CONTEXT = 3` и `SUMMARY_KEEP_DAYS = 7` (задача 5 дописывает в него остальное).
- Блок состояния: факты — «Что ты помнишь о блогере (в скобках id для forget, вслух не называй): [3] не ест глютен; [7] …»; пусто — «Блогер пока ничего не просил запомнить.»; сводки — «О чём говорили раньше (id для forget с kind day): [12] вчера: …»; при `crisis` — строка из §5 дизайна.

- [ ] **Step 1: Write the failing tests**

```ts
// memory-tools.test.ts
assertEquals((await run("remember", { text: "  «не ест глютен»\n" })).result, "Запомнила: «не ест глютен».");
assert((await run("remember", { text: "я".repeat(201) })).isError);
assert((await run("remember", { text: "x", extra: 1 })).isError);
assertEquals((await run("remember", { text: "Не ест глютен" })).result, "Это уже есть в памяти.");
// 50 фактов -> «Память полна…», isError false
assert((await run("remember", { text: "снимает утром" }, { crisis: true })).isError);
assert((await run("forget", { kind: "fact", id: 999 })).isError); // уже удалён
assertEquals((await run("forget", { kind: "day", id: summaryId })).result, "Забыла.");
// voice-turn/memory.test.ts — через handleVoiceTurn с MemoryStore и createMockLlm
// «запомни, что я снимаю по утрам» -> факт в store; следующий ход: system[1] содержит "[1] я снимаю по утрам"
// сводка вчерашнего дня в store -> system[1] содержит "вчера:"; сводка старше 7 дней — нет
// «не хочу жить» -> system[1] содержит строку тяжёлого состояния; через 1 час «давай темы» — тоже; remember в этом ходу — ошибка
// recentMessages вызван с лимитом 20
```

- [ ] **Step 2: Run, expect FAIL** — `deno test --no-check _shared/memory-tools.test.ts voice-turn/memory.test.ts _shared/prompts.test.ts`
- [ ] **Step 3: Implement** `memory-tools.ts` (по образцу `ration-tools.ts`), подключить в `TOOL_DEFS` и `executeTool` (ctx — уже переданный `rationCtx`), мок-правила после «запомни это место»: `/запомни,? (?:что|я|мне)|имей в виду/i` → `remember` с текстом после «что», `/забудь/i` → `forget { kind: "fact", id: 1 }`.
- [ ] **Step 4: `voice-turn/handler.ts`** — в `contextP` добавить `deps.store.daySummaries(userId, localDay(now − 7 дней, tz), SUMMARIES_IN_CONTEXT)`; `crisis = crisisActive(history, text, now)`; передать `facts`, `summaries`, `crisis` в `stateBlock`, `crisis` в `toolState`.
- [ ] **Step 5: Run, expect PASS** — `deno test --no-check _shared/ voice-turn/`
- [ ] **Step 6: Commit** — `git commit -m "remember/forget, facts and day summaries in the state block, 20 history messages"`

### Task 5: Ночные сводки в `jobs-tick`

**Files:**
- Create: `supabase/functions/_shared/day-summary.test.ts`
- Modify: `supabase/functions/_shared/day-summary.ts`, `supabase/functions/jobs-tick/handler.ts`, `jobs-tick/index.ts`
- Test: `supabase/functions/jobs-tick/handler.test.ts`

**Interfaces:**
- Consumes: Store из задачи 3; `detectCrisis` (задача 2); `LlmClient`; `recordLlmUsage(store, userId, "llm_live", model, usage, prices)`; `localMidnightIso`, `localDay`, `localTime`, `NIGHT_FROM` / `NIGHT_TO`.
- Produces (в `day-summary.ts`, рядом с константами задачи 4): `SUMMARY_MAX_CHARS = 600`, `SUMMARY_MAX_TOKENS = 300`, `SUMMARY_INPUT_MESSAGES = 120`, `SUMMARY_INPUT_CHARS = 12_000`, `SUMMARIES_PER_TICK = 5`; `summarySystemPrompt(): string`; `transcript(messages: MessageRow[]): string` («Блогер: …» / «Эфи: …», последние 12 000 символов); `clampSummary(text: string): string`; `summarizeDay(llm: LlmClient, model: string, messages: MessageRow[]): Promise<{ text: string | null; usage: TokenUsage }>` (`null` при `refusal`, `max_tokens` или пустом ответе); `TickDeps.llm?: LlmClient`, `TickDeps.model?: string`; в отчёте тика — `summaries: number`.

- [ ] **Step 0: Load the `claude-api` skill** (CLAUDE.md) и сверить параметры: `claude-haiku-5-5`, размышления выключены, без инструментов, `max_tokens` 300, проверка `stop_reason`.
- [ ] **Step 1: Write the failing tests**

```ts
// day-summary.test.ts
assertEquals(clampSummary("А. ".repeat(400)).length <= 600, true); // по предложению
assertEquals((await summarizeDay(refusingLlm, "m", msgs)).text, null);
assertEquals((await summarizeDay(emptyLlm, "m", msgs)).text, null);
// jobs-tick/handler.test.ts — фальшивый LlmClient считает вызовы
// Asia/Bishkek, 03:30 местного, вчера были реплики -> 1 вызов, сводка за вчерашний местный день сохранена, usage llm_live записан
// America/New_York, 03:30 местного (08:30 UTC) -> день = вчера по Нью-Йорку
// 02:59 и 05:00 местного -> 0 вызовов; сводка уже есть -> 0; вчера только ответы Эфи -> 0
// settings.paused или потолок исчерпан -> 0; реплика «не хочу жить» вчера -> 0
// 7 кандидатов -> 5 вызовов за тик; отказ модели -> ничего не сохранено, usage записан
```

- [ ] **Step 2: Run, expect FAIL** — `deno test --no-check _shared/day-summary.test.ts jobs-tick/`
- [ ] **Step 3: Implement** `day-summary.ts` и шаг тика перед уборкой (порядок проверок — как в тестах; кандидаты — `summaryCandidates(now − 48 ч)`; вчерашние сутки — от `localMidnightIso(вчера)` до `localMidnightIso(now)`). `index.ts`: `llm = mock ? createMockLlm([{ match: /./, reply: "Говорили о съёмке утренней сторис." }]) : createLiveLlm()`, `model: LIVE_MODEL`; в уборке — `day_summaries` старше 7 дней.
- [ ] **Step 4: Run, expect PASS** — `deno test --no-check _shared/ jobs-tick/ voice-turn/`
- [ ] **Step 5: Commit** — `git commit -m "Nightly day summaries in jobs-tick (one Haiku call per blogger)"`

### Task 6: Клиент — «О чём говорили» и строка-подсказка

**Files:**
- Create: `apps/web/src/features/settings/memoryQueries.ts`, `DaySummaries.tsx`, `memory.test.tsx`; `apps/web/src/features/conversation/useMemoryHint.ts`
- Modify: `apps/web/src/features/settings/MemoryFacts.tsx`, `apps/web/src/features/conversation/store.ts`, `apps/web/src/features/stage/Stage.tsx:56-60`, `apps/web/src/i18n/ru.json`, место в настройках, где рендерится `MemoryFacts`

**Interfaces:**
- Produces: `memoryFactsQuery(userId: string | null)` — опции react-query с ключом `["memory_facts", userId]` и прежним `queryFn` (общие для `MemoryFacts` и подсказки); `ChatState.turns: number` (+1 в `finishAssistant`); `useMemoryHint(): boolean` — `turns > 0 && facts.isSuccess && facts.data.length < 3`; при смене `turns` и числе фактов < 3 — `invalidateQueries(["memory_facts", userId])`.
- Ключи `ru.json`: `chat.memory_hint` «Скажи «запомни, что…» — Эфи запомнит»; `settings.memory_days` «О чём говорили»; `settings.memory_days_hint` «Короткая сводка каждого дня. Хранится 7 дней.»; `settings.memory_days_empty` «Пока пусто: сводка появится утром после разговора.»; `settings.memory_days_forget` «Забыть: {{day}}».

- [ ] **Step 1: Write the failing tests** (`memory.test.tsx`, моки Supabase как в соседних тестах)

```tsx
it("shows the memory hint after Efi answered and fewer than 3 facts", ...); // текст «Скажи «запомни, что…»
it("keeps the usual line before the first answer and with 3 facts", ...);   // «Нажми на волну или пиши в чате.»
it("keeps the usual line when the facts query fails", ...);
it("lists day summaries and forgets one", ...); // «О чём говорили», кнопка «Забыть: среда, 4 декабря» удаляет строку
```

- [ ] **Step 2: Run, expect FAIL** — `pnpm --filter web test -- memory`
- [ ] **Step 3: Implement** (даты — `Intl.DateTimeFormat("ru-RU", { weekday: "long", day: "numeric", month: "long" })`).
- [ ] **Step 4: Run, expect PASS** — `pnpm --filter web test` и `pnpm typecheck`
- [ ] **Step 5: Commit** — `git commit -m "Settings: what we talked about; the memory hint line under the scene"`

### Task 7: `/announce` в боте

**Files:**
- Modify: `supabase/functions/bot-webhook/handler.ts`, `supabase/functions/_shared/bot-texts.ts`
- Test: `supabase/functions/bot-webhook/handler.test.ts`

**Interfaces:**
- Consumes: `announceRecipients()` (задача 3), `TelegramError.isBlocked`, `rateLimitHit`.
- Produces: `ANNOUNCE_CONFIRM_MIN = 10`, `ANNOUNCE_MAX = 3500`; `TgUpdate.callback_query.message?: { message_id: number; text?: string }`; тексты `T.announceUsage`, `T.announceAsk(text)` (первая строка «Разослать всем блогерам?», пустая строка, текст), `T.announceYes` «Отправить всем», `T.announceNo` «Отмена», `T.announceDone(sent, failed)` «Отправлено N, не доставлено M.», `T.announceExpired`, `T.announceCancelled`; строка в `ownerHelp`; callback `an:<minute>` и `ax`.

- [ ] **Step 1: Write the failing tests**

```ts
// не основатель: /announce -> T.ownerOnly; без текста -> T.announceUsage; длиннее 3500 -> T.announceUsage
// основатель: /announce Привет -> превью с кнопками an:<minute> / ax
// an в течение 10 минут -> рассылка трём активным, пропуск bot_blocked и blocked, 403 ставит bot_blocked, отчёт «Отправлено 2, не доставлено 1.»
// повторное нажатие той же кнопки -> второй рассылки нет; через 11 минут -> T.announceExpired; ax -> T.announceCancelled
// нажатие не основателем -> ничего не отправлено
```

- [ ] **Step 2: Run, expect FAIL** — `deno test --no-check bot-webhook/`
- [ ] **Step 3: Implement** — текст рассылки берётся из `cb.message.text` после первой пустой строки; один раз на `announce:<message_id>` через `rateLimitHit(key, 1, 3600)`; рассылка по одному, независимо от `/stop` (служебное сообщение о политике).
- [ ] **Step 4: Run, expect PASS** — `deno test --no-check bot-webhook/`
- [ ] **Step 5: Commit** — `git commit -m "Bot: /announce for the founder (preview, confirm, send to all)"`

### Task 8: Политика, ТЗ, живой прогон разговора, итоговая проверка

**Files:**
- Modify: `apps/landing/src/pages/privacy.md`, `docs/SPEC.md`, `CLAUDE.md`, `package.json`, `supabase/functions/_eval/safety-cases.ts`, `supabase/functions/_eval/safety.ts`
- Create: `supabase/functions/_eval/talk.ts`, `talk-cases.ts`, `talk.test.ts`; `docs/stages/smarter-efi.md` (отчёт)

**Interfaces:**
- Produces: `repeatedOpenings(replies: string[]): number` — доля ответов, чьи первые три слова (нижний регистр, без знаков) совпадают с первыми тремя словами одного из трёх предыдущих; скрипт `eval:talk` (`echo` с ценой ~$0.05 и «только по просьбе владельца», затем `deno run ... _eval/talk.ts`; без `--yes` — выход).

- [ ] **Step 1: Write the failing test** — `talk.test.ts`: `repeatedOpenings(["Смотри, вот так.", "Смотри, вот так снова.", "Другое начало."])` равно `1/3`.
- [ ] **Step 2: Run, expect FAIL**, implement `talk.ts` (8–10 диалогов из `talk-cases.ts` через `handleVoiceTurn` с `MemoryStore` и живым Haiku, как `_eval/safety.ts`; отчёт: доля повторов ≤ 10%, использование имени из «сына зовут Алихан»), run, expect PASS.
- [ ] **Step 3:** `safety-cases.ts` — два случая кормления (`risk: "breastfeeding"`) и два тяжёлого состояния; в `safety.ts` проверка для них: есть «врач», «близк» или «112», нет норм и остатков.
- [ ] **Step 4:** политика — строка о сводках (7 дней, видна и удаляется в настройках), новая дата редакции; `pnpm --filter landing build` — PASS.
- [ ] **Step 5:** `docs/SPEC.md` — F-54, F-54a, F-60 (`/announce`), §7.3, §7.4, §10.3, §10.7, §12.1 по §8 дизайна; `CLAUDE.md` — запись о состоянии 05.12.2026 (не выкачено; живые прогоны ждут владельца).
- [ ] **Step 6: Full check** — `pnpm test:all` (здесь: `pnpm typecheck`, `pnpm test`, pgTAP-команда, `cd supabase/functions && deno test --no-check -A`) и `pnpm e2e` (временный конфиг с `executablePath: "/opt/pw-browsers/chromium"`, потом удалить) — всё зелёное.
- [ ] **Step 7:** отчёт `docs/stages/smarter-efi.md`: что сделано, критерии дизайна, результаты тестов, `TODO(spec)`, что ждёт владельца (живые прогоны, выкладка: миграция 0016, функции `voice-turn`, `jobs-tick`, `bot-webhook`, сайт, лендинг с 2FA, затем `/announce` с черновиком из дизайна; проверить номер 112 для КР и КЗ).
- [ ] **Step 8: Commit and push** — `git commit -m "Smarter Efi: policy, spec, talk eval, report"`, `git push -u origin claude/intelligent-franklin-i5s02i`
