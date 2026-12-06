# «Эфи в кармане»: отчёт

06.12.2026. Сделано по дизайну `docs/superpowers/specs/2026-12-05-pocket-efi-design.md` (меню — вариант Б «список», §16) и плану `docs/superpowers/plans/2026-12-05-pocket-efi.md`; прототипы — `docs/superpowers/specs/2026-12-05-pocket-efi-prototype.html` и `2026-12-05-pocket-menu-prototype.html`. Это вторая часть разделения «телефон / ноутбук»: студия на ноутбуке сделана раньше (`docs/stages/laptop-studio.md`). Всё проверено локально в тестовом режиме (`SERVICES_MODE=mock`). Ничего не выкачено: миграция 0019, функции и слияние в `main` ждут твоего согласия (последний раздел).

Решения владельца:
- Телефон снимает сам, Lefiria помогает: при открытии — одно дело на 10 минут, съёмка в Lefiria поверх камеры, видео остаётся на телефоне.
- Порядок дел: ролик → сторис → идея → место → еда.
- Темы, сценарии и сторис пишутся ночью всем, кто заходил за последние 3 дня, даже с выключенными уведомлениями.
- Меню на телефоне — список из шести разделов с пояснениями, фразами для голоса и быстрыми настройками; настройки — внутри меню.

## Что сделано

**Данные** (миграция `20261205000019_pocket.sql`, дизайн §11).
- `ideas` — копилка идей: 3–300 символов, повтор не пишется (без учёта регистра, ICU), до 100 на блогера, `used_topic_id`. Блогер читает и удаляет свои.
- `stories` — три сторис дня (`show` до 80, `text` до 160, `status` ready/shot). Блогер читает свои и меняет только `status`.
- `topics.idea_id` — тема из копилки.
- Ограничения профиля: имя помощника 1–40, обращение до 40, голос — `v1`–`v3`.
- `touch_seen()` — приложение само отмечает «заходил», не чаще раза в 10 минут, только себе.

**Копилка идей на сервере** (`_shared/ideas.ts`, `voice-turn`, дизайн §6).
- Инструмент `save_idea` (только по просьбе, можно в мягком режиме), `forget` с `kind: idea`, в блоке состояния — число идей и до 10 последних с id.
- Флаг `idea=1`: фраза уходит в копилку как сказана, без модели, без озвучки и без записи в разговор; событие `idea {id, text, duplicate}`, `ideas_full` при 100.

**Сторис и идеи в темах** (`_shared/content.ts`, ночной разбор, дизайн §5–§6).
- Темы дня и ночной разбор одним ответом пишут три сторис; старый пакет без сторис принимается.
- До 10 неиспользованных идей уходят в запрос тем как данные; тема из идеи помечает идею, и в следующие ночи она не передаётся.

**Темы ночью всем, кто заходил** (`jobs-tick`, дизайн §5).
- 05:00–06:00 по поясу блогера: задача `topics` каждому активному, кто заходил за 3 дня, независимо от уведомлений; не ставится при готовых темах, идущем разборе, задаче в очереди, перерыве и потолке. Ночная задача не объявляется голосом. Упавшую задачу ставят ещё один раз, не больше двух за ночь.
- Утренний дайджест отправляет готовые темы; если их нет — ставит задачу, как раньше.
- Уборка: тексты сторис старше 30 дней.

**Задняя камера на сервере** (`app-actions`: `place_check`, `food_photo`; `_shared/place-check.ts`, `food-photo.ts`, общий `vision-live.ts`, дизайн §7–§8).
- Место: Haiku 5.5 по одному кадру — фраза до 120 символов, название до 30 и до двух меток (свет, фон) в клетках 3×3; о людях модель не говорит; до 12 в час.
- Еда: до 5 блюд, запись тем же путём, что голос и ручной ввод (`addFood`, источник `camera`), ответ с видом рациона и мягким режимом; еды нет — `not_food`, ничего не записано; до 20 в час.
- Кадр нигде не хранится; расход пишется как `llm_live` (и при `not_food` — вызов был оплачен).

**Голоса** (`app-actions`: `voices`, `voice_preview`, дизайн §16).
- `voices` — голоса из настроек с настоящим `voice_id`.
- `voice_preview` — короткая фраза с именем помощника в очередь озвучки; лимиты голоса, до 10 в час.

**Выбор дела и сцена `task`** (`apps/web/src/features/pocket/`, дизайн §1–§3, §9–§10).
- Сцена открывается при запуске и после 30 минут в фоне; не открывается поверх съёмки и экранов дела.
- Порядок владельца, «другое дело» (пропущенное — в конец), окна еды по поясу блогера, совет только при включённых советах.
- «Дело сделано» (минуты, сколько роликов снято, дела дня), «На сегодня всё», «Хватит на сегодня» до конца местных суток. Отметки — на устройстве.

**Запись ролика** (`PhoneRecorder`, `recorder.ts`, дизайн §4).
- Экран записи на весь экран: живое видео (передняя по умолчанию, ⟲ — задняя), суфлёр студии наверху у объектива, «● 0:07 · дубль N».
- Звук видео — из микрофона голосового сеанса (один захват). Дубль до 3 минут, mp4 где можно, иначе webm с подсказкой.
- «Дубль снят»: превью, «Сохранить в «Фото»» и «В Instagram» через системное «Поделиться» (без него — скачивание), «Ещё дубль»; несохранённый дубль — вопрос перед выходом; свернула — дубль сохранён в памяти; экран не гаснет.
- Без камеры или `MediaRecorder` — прежний суфлёр с тостом.

**Сторис дня** (`StoryRecorder`, дизайн §5).
- Три сторис по очереди, фраза над камерой, удержание или нажатие-нажатие, кольцо 15 секунд, «Сторис N из 3 готова», сохранение и Instagram, «переснять»; сторис отмечается `shot`.

**Идея** (`IdeaView`, дизайн §6). Экран сразу слушает, можно написать с клавиатуры; «Записала.» с новой идеей в копилке. Копилка — блок «Копилка идей · N» в сцене сценариев.

**Место и еда задней камерой** (`RearViewfinder`, `PlaceView`, `FoodView`, дизайн §7–§8). Задний видоискатель на весь экран, метки поверх видео, шторки «Запомнить» / «Ещё место» и «Записала в рацион» («осталось N ккал» — только когда сервер прислал норму и нет мягкого режима).

**Настройки и меню** (`settings/`, `stage/MenuSheet.tsx`, `stage/MenuList.tsx`, дизайн §16).
- Одна страница настроек для телефона и ноутбука: строки раскрываются по одной; имя помощника и обращение 1–40, голос с пробой, характер.
- Меню телефона: шесть разделов с пояснением, фразой и значением справа, «Еда и вес» при выключенных советах, точка на кнопке до первого открытия, быстрые настройки с откатом при ошибке, «Все настройки» — страница в той же шторке.

## Проверка (06.12.2026)

| Что | Команда | Итог |
|---|---|---|
| Типы | `pnpm typecheck` | без ошибок |
| Vitest (`apps/web`) | `pnpm test` | 303 из 303 |
| pgTAP (`scripts/local-db`, в контейнере от `postgres`) | `runuser -u postgres -- env HOME=/tmp TMPDIR=/tmp node scripts/local-db/run.mjs` | 283 проверки, все прошли |
| Deno | `cd supabase/functions && SERVICES_MODE=mock deno test --no-check --allow-env .` | 373 из 373 |
| Playwright | `E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm exec playwright test --trace off` (в `apps/web`) | 20 из 20 |
| Лендинг | `pnpm --filter landing build` | собран, 5 страниц |

`pnpm test:fn` с проверкой типов показывает те же 6 старых ошибок `Uint8Array`/`BlobPart` (`_shared/auth.ts`, три старых теста `voice-turn`), что и до этой работы; новых нет.

Новый e2e `pocket.spec.ts` (телефон 390×844, поддельные камера и микрофон): меню → «Рацион», «Все настройки» → характер; дело «Ролик» → дубль → «Сохранить в «Фото»» → «Дело сделано»; три сторис; идея голосом; место с метками и «Запомнить»; еда по фото в обед.

**Что нашёл e2e** (исправлено, у каждого — тест, который сначала падал):
1. Холодный старт: сцена дела висела на «Подбираю дело…», потому что данные запрашивались до того, как стал известен владелец данных.
2. Камера в StrictMode: быстрый закрыть-открыть оставлял скрытое видео без потока. Теперь каждый старт и стоп получает номер, и опоздавший старт гасит свой поток.
3. Кнопка записи нажималась до того, как камера включилась, и ничего не происходило. Теперь она недоступна, пока нет потока (ролик и сторис).
4. «Готово» после дубля из дела не вело к «Дело сделано» в StrictMode.

## Итоговое ревью ветки (06.12.2026)

Отдельный проход по всей ветке: сервер и миграция, затем приложение, затем мок-API и e2e. Шесть исправлений, у каждого — тест, который сначала падал:

1. **Ночные темы при сбое писались каждую минуту.** Упавшая задача `topics` ставилась заново на каждом тике окна 05:00–06:00, пока не кончался дневной лимит сценариев блогера (10): платные вызовы впустую и ни одного сценария по просьбе до конца дня. Теперь не больше двух попыток за ночь (`NIGHT_TOPIC_TRIES`).
2. **Записанный по фото обед предлагался снова.** После «Готово» и «Ещё дело» сцена дела опять показывала «Запиши обед»: время приёмов пищи читалось только при входе в сцену. Теперь читается при каждой смене экрана внутри сцены.
3. **Длинная идея голосом отклонялась как шум.** Фраза длиннее 300 символов получала «Не расслышала, скажи ещё раз». Теперь сохраняется до последнего целого слова в пределах 300.
4. **«Сменить камеру» до включения камеры закрывала запись.** Нажатие в первую секунду читалось как «камеры нет»: ролик уходил в старый суфлёр, сторис показывали «Камера недоступна». Теперь кнопка ждёт камеру.
5. **«Осталось N ккал» в мягком режиме прятало только приложение.** Сервер присылал норму и остаток вместе с флагом `soft`. Теперь в мягком режиме ответ `food_photo` приходит без нормы, остатка и цели (`withoutAdvice`); записи и «съедено» остаются, `coaching` не меняется. Приложение в этом случае не подменяет вид сцены рациона ответом, а читает его заново. При риске рациона (`coaching = false`) сервер и раньше не присылал норму и остаток.
6. **Минута тишины во время дубля выключала звук видео.** Голосовой сеанс вставал на паузу и закрывал микрофон, остаток ролика писался без звука и без предупреждения. Теперь, пока на телефоне идёт запись дубля, тишина сеанс не останавливает (`holdOpen`); после дубля минута тишины считается как раньше. Сворачивание приложения по-прежнему останавливает дубль. Сторис это не касалось: у них свой микрофон, сеанс там на паузе. Студия на ноутбуке не менялась: видео там не пишется, а пауза дубля по тишине задумана.

Замечания без правки (решает владелец):
- Мягкий режим в остальных путях рациона: голосовая сцена `ration` и `food_add` отдают норму и остаток и в мягком режиме. Это не пропуск, а правило SPEC §10.3 («Рацион режим не трогает»); менять его — отдельное решение, шире одной строки.
- После дела «Идея», «Место» или «Еда» отметка «пришла из дела» не сбрасывается: ролик, открытый потом из «Сценариев», по «Готово» ведёт на «Дело сделано · 0 мин», а не на «Сегодня».
- Если после возвращения из фона телефон погасил камеру, кнопка записи ничего не делает, пока не выйти с экрана и не зайти снова (проверить на настоящем телефоне).
- На «Дело сделано» минуты считаются от нажатия «Начать»; если дело закончено на другой день, число будет большим.
- Набранная идея короче 3 символов получает строку «Не расслышала, скажи ещё раз».
- Если на экран записи прийти голосом при включённом разговоре, микрофон слушает ещё до первого дубля и тратит секунды съёмки.
- Ход с флагом `idea` всё равно читает весь контекст разговора (история, факты, рацион, темы), хотя не использует его.
- На холодном старте «Хватит на сегодня» сверяется с поясом по умолчанию, пока профиль не загрузился.
- Мок-API принимает идею от 2 символов и не пишет сторис в обычной задаче тем (только в заготовке `today`).
- Пока новые функции не выложены, экран «Идея» на сайте отвечает «Не получилось записать», а фраза уходит в обычный разговор: функции лучше выложить сразу после слияния.

## Решения исполнителя

Полный список — в приложении в конце отчёта; главные:

1. **Телефон слушает микрофон только во время дубля**: звук видео берётся из того же сеанса, поэтому запись начинается через ~0,3 с после нажатия, а первый раз браузер спросит про микрофон. Голосом «стоп» и тишина 2 с после последнего слова тоже заканчивают дубль.
2. **Пока не нажата запись, суфлёр стоит** (новая фаза студии `ready`): иначе репетиция могла закончить дубль голосом и отметить сценарий снятым без видео.
3. **На каждом экране записи микрофон включается заново** (не запоминается): отказ, запомненный на устройстве, иначе делал бы все видео немыми. Без микрофона видео пишется без звука с подписью.
4. **Сторис — экран внутри сцены `task`**, а не сцена `shoot`: так голосовые команды съёмки не включаются.
5. **Экран «Идея» выключает рацию на время визита**: «Закончишь — просто замолчи» требует определения тишины.
6. **Идею пишут в поле на самом экране «Идея»**, а не в шторке чата (дизайн §6): иначе идеи смешались бы с разговором.
7. **На телефоне в сцене мест вместо старой формы с передней камерой — «Найти новое место»** задней камерой; на ноутбуке всё как было.
8. **«осталось N ккал» после фото еды** — только из ответа сервера, приложение ничего не складывает (§10.3).
9. **«Готово!» из прототипа стало «Готово.»** — в интерфейсе нет восклицательных знаков (§11.1).
10. **Мок-API отвечает теми же заглушками, что сервер в тестовом режиме** (место «кухня у окна», две метки; два блюда), а не текстами из плана.

## TODO(spec)

Новых `TODO(spec)` нет. `docs/prototype.html` этого не показывает: по меню, сцене `task` и съёмке на телефоне верны SPEC (F-11, F-11a, F-26a, F-39a–c, F-40a, F-42c, §11.3, §11.4) и прототипы в `docs/superpowers/specs/`.

## Ждёт владельца

1. **Миграция 0019** (`20261205000019_pocket.sql`). Перед ней проверить в живой базе, что ограничения профиля не упадут:
   ```sql
   select count(*) filter (where char_length(assistant_name) not between 1 and 40) as bad_assistant,
          count(*) filter (where char_length(display_name) > 40) as bad_display,
          count(*) filter (where voice_key not in ('v1','v2','v3')) as bad_voice
   from profiles;
   ```
   Все три — нули; иначе сначала поправить эти строки. Выкладка — как раньше (в одной транзакции с записью версии).

   **Сделано 06.12.2026 с согласия владельца:** проверка — нули (2 профиля), ICU и `enforce_row_cap` в базе есть; миграция выложена через Supabase MCP `execute_sql` одной транзакцией с записью версии `20261205000019`. После неё проверено: RLS на `ideas` и `stories`, у `authenticated` только чтение и удаление идей и `update (status)` у сторис, у `anon` прав нет, `touch_seen()` — только `authenticated`, `topics.idea_id` и три ограничения профиля на месте.
2. **Функции** — с Mac, из корня репозитория, после миграции: `npx --yes supabase@latest functions deploy voice-turn app-actions jobs-tick --project-ref esubrzcurbchleoctntc --use-api`. До этого на сайте нет копилки, сторис, места и еды по фото, проб голоса; ночных тем для всех тоже нет. `bot-webhook` выкатывать не нужно. **Сделано 06.12.2026:** владелец выложил с Mac — `voice-turn` v22, `app-actions` v11, `jobs-tick` v9.
3. **Слияние в `main`** — сайт и лендинг (новая политика) пересоберёт Vercel. Дата политики — 6 декабря 2026; если лендинг выйдет в другой день, поправить `updated` в `apps/landing/src/pages/privacy.md`. **Сделано 06.12.2026:** слияние `8f400be`, перед пушем на слитом дереве — проверка типов, Vitest 303, pgTAP 283, Deno 373.
4. **Руками на настоящем iPhone и Android**:
   - запись ролика со звуком, «Сохранить видео» в «Фото», «В Instagram» через «Поделиться»;
   - один микрофон для записи и суфлёра (суфлёр идёт за голосом во время записи);
   - задняя камера (⟲, место, еда);
   - экран не гаснет во время записи (Wake Lock);
   - свернуть приложение во время записи — дубль сохранён;
   - сторис: удержание и кольцо 15 секунд;
   - safe-area и меню на iPhone.
5. **Живые `place_check`, `food_photo`, `voice_preview`** — платно, только по твоей просьбе (сотые доли цента за вызов).

## Приложение: все решения исполнителя

Дословно из журнала плана (на английском, как записывались по ходу работы): что решено, почему и чего стоит ошибка.

- Setup: Ruling: no separate worktree; work on claude/intelligent-franklin-i5s02i (harness-assigned branch, not main; CLAUDE.md: worktree sessions do not start for this repo) — cost if wrong: none, branch is isolated.
- Setup: Ruling: final whole-branch review by a separate reviewer subagent that reviews AND fixes (owner's explicit instruction, overrides the skill's "executor fixes") — cost if wrong: fixes not TDD-verified by me; I re-run the suite after it.
- Task 1: Ruling: ideas unique index uses lower(btrim(text) collate "und-x-icu") instead of plain lower() — the local test DB runs with locale C where lower() does not fold Cyrillic; ICU folds the same on any locale (Supabase has ICU) — cost if wrong: if ICU were missing in prod the migration would fail loudly at apply time, not silently.
- Task 2: Ruling: phrase tidying moved to new _shared/tidy.ts (tidyPhrase; tidyFact and tidyIdea alias it) — ideas.ts ↔ memory-tools.ts import cycle crashed at module init — cost if wrong: none (pure function).
- Task 2: Ruling: an idea turn sends no `transcript` event (only `idea` then `done`) — the idea event carries the stored text; matches the plan's event list — cost if wrong: client shows the text only after saving (~same moment).
- Task 3: Ruling: TopicRow gets idea_id too and the topic selects read it (plan named only NewTopic.idea_id) — saveDayExtras marks ideas from the stored topics — cost if wrong: none; the select fails on live until migration 0019 is applied, which ships with these functions anyway.
- Task 3: Ruling: validateTopics without story_* gives stories: [] (not an error), like validateAnalysis for an old batch — the schema requires them, so this only softens a malformed answer; the topics still land — cost if wrong: a day without stories instead of a failed topics job.
- Task 3: Ruling: the stories and ideas rules go into WRITER_SYSTEM under «Когда пишешь темы дня:» (shared constants STORIES_RULE, IDEAS_RULE, reused in ANALYSIS_SYSTEM) — WRITER_SYSTEM also serves script/revise, the heading keeps those calls from writing stories — cost if wrong: slightly longer system prompt for script/revise.
- Task 3: Ruling: the runJob topics test lives in jobs-tick/handler.test.ts and calls runJob directly (not via the morning tick) — Task 4 changes who gets night topics; the test should not depend on that — cost if wrong: none.
- Task 3: Ruling: scripts/dev-mock-api.mjs updated now to the new signatures only (topics(..., []) and ideas: [] for the analyzer); stories in the mock API stay for Task 18 — otherwise the mock API and e2e would break between tasks — cost if wrong: none.
- Task 4: Ruling: no new ContentStore.topicsCandidates — the night step reuses Store.summaryCandidates(sinceIso), the identical query (active, last_seen_at >= since) — cost if wrong: if the two rules ever differ, split then; one query less to keep in step now.
- Task 4: Ruling: the night step runs right after the stuck jobs and before the digest, wrapped in a catch like the summaries step (its failure does not stop the digest or cleanup) — cost if wrong: an error is only logged.
- Task 5: Ruling: frame-check-live.ts now calls askImageJson too (the same request, moved into vision-live.ts) and frameCheck uses the shared photoGate — one copy of the vision call and of the gate instead of three — cost if wrong: live «Проверь кадр» is untested by the suite (as before); the request body is byte-for-byte the same shape.
- Task 5: Ruling: the claude-api skill was loaded earlier this session (before compaction); vision-live.ts moves the already-checked call, so it was not loaded again — cost if wrong: none, no new API surface.
- Task 5: Ruling: a not_food answer (empty items) still records the llm_live spend before the 422 — the call was paid — cost if wrong: none.
- Task 7: Ruling: store tests (fetchToday stories, deleteIdea, markStoryShot, touchSeen, fetchMealTimes) live in a new src/features/content/store.test.ts with a chainable supabase() mock, not in content.test.tsx — that file renders scenes without a supabase mock and mocking it there would touch every test in it — costs one extra test file if wrong.
- Task 7: Ruling: topicsAt is read only under RLS (fetchToday, created_at of the earliest topic); the server's todayView does not send it, readContentScene gives null, and setToday keeps the previous topicsAt for the same day when the incoming view has topics but no topicsAt — the brief changes only client files — if wrong, the menu dot (task 17) may stay off until the next RLS read of today.
- Task 8: Ruling: TaskCard gets a `why` field (i18n key of the line under the heading) beside `title` — the explanation depends on data (empty idea box, stories with or without a topic, the meal) and deciding it in the pure picker keeps it testable and the scene dumb — if wrong, task 9 ignores one field.
- Task 8: Ruling: buildTasks returns null (placeholder) when today.day is not the profile's local day — at midnight with the app open yesterday's view would offer yesterday's script; task 9's usePocketData must refresh today when the scene opens — if wrong and nothing refreshes, the card stays a placeholder until the next read.
- Task 8: Ruling: added isIdeaToday(createdAt[], now, tz) to pickTask.ts for usePocketData (task 9) and the Review Focus midnight line; food ignores entries of another local day — the brief gives PocketData.ideaToday but no helper — costs nothing if unused.
- Task 8: Ruling: only day, offered, done, startedAt, enoughDay, menuOpenedAt are kept on the device; skipped, hiddenAt and from last for the visit — design §2 says a skipped task goes to the end «до конца сеанса» — if wrong, a skipped task comes back first after a restart.
- Task 8: Ruling: localDay is imported from features/ration/store (the brief says shared/lib; it lives there) — no cost.
- Task 9: Ruling: «Дело сделано» shows «ушло из 10» only up to 10 minutes; over 10 it is just «{N} мин» — design §9 says so; the plan's test said «12 мин · ушло из 10», tests now use 7 and 14 — if wrong, one caption is missing at 11–13 minutes.
- Task 9: Ruling: the heading is «Готово.» not «Готово!» — SPEC §11.1 forbids exclamation marks in UI (ru.test enforces it); the design copied the prototype — costs nothing.
- Task 9: Ruling: usePocket gains lastMinutes (set by finish, read by DoneView) and recording/setRecording (set by the recording screens of tasks 10–12; the lifecycle does not open task while it is true) — the brief names the conditions but no state for them — if wrong, a later task renames two fields.
- Task 9: Ruling: startTask(card) starts the clock (usePocket.start) and calls a starter registered by kind via registerTaskStarter in stage/store — tasks 11–15 register their screens there instead of editing the stage store — if wrong, the later tasks call their screens directly.
- Task 9: Ruling: touch_seen is called at start and on every return on a laptop too (only the scene switch is phone-only) — design §5 says the app marks «заходила» itself, for every device — costs one cheap RPC per return.
- Task 9: Ruling: after a return that opened (or would have opened) the task, the background clock restarts (hide(now)) so one long absence counts once — not in the brief — if wrong, nothing visible.
- Task 10: Ruling: TakeRecorder takes an optional `format` (the container; found from MediaRecorder.isTypeSupported when absent) and onAutoStop receives the take — the brief's onAutoStop() had no way to hand over a take that stop() can no longer return — if wrong, callers ignore one argument.
- Task 10: Ruling: saveVideo falls back to a download when share fails with anything but AbortError (e.g. NotAllowedError after the gesture expired); AbortError stays «cancelled» (Review Focus) — if wrong, a failed share downloads instead of asking again.
- Task 11: Ruling: new studio phase "ready" (openFor opts.hold, holdTake) — the phone take waits for the record button; in the brief's "prompt" a rehearsal could end the take by voice or by the 2-s end and mark the script shot with no video — costs one more phase in the studio store.
- Task 11: Ruling: on the phone the microphone listens only during a take; the record press starts the voice session and waits for it, because the video's sound is that session's microphone — costs ~0.3 s before recording starts and the first permission prompt comes at the first record press; saves the shoot limit while she gets ready.
- Task 11: Ruling: voice «стоп» (studio pause) while recording stops the take like «снято», and the studio's text end (2 s quiet after the last word) also ends the recording — costs: no mid-take text pause on the phone; a 2-s pause at the very end ends the video there.
- Task 11: Ruling: useRecorderGuard.tsx (not .ts: it returns JSX) and it takes the save function — «Сохранить» in the question saves and then goes on with what was asked — costs nothing if wrong but a signature change.
- Task 11: Ruling: scene changes are held by setLeaveGuard in the stage store (the recorder unmounts with the scene, so it refuses the change first and asks) — costs a module-level hook in the stage store.
- Task 11: Ruling: the saved view has its own ✕ (= «Готово» after a save); ✕ while recording stops the take instead of leaving; ✕ before a new take after a saved one counts as «Готово» — costs: that last path counts the reel task done.
- Task 11: Ruling: each visit forces the studio mic switch on for the screen (not saved): a refusal remembered on this device would otherwise leave every phone video silent; a refused mic records video only with the line «Нет доступа к микрофону — видео без звука…» — design names only camera/MediaRecorder for the fallback.
- Task 11: Ruling: controller.ts unchanged — shootLimitReached already skips the toast while useStudio.open, which the phone recorder sets; the shoot limit keeps the studio's behaviour (voice commands stop, steps by tap, the text still follows the voice level).
- Task 11: Ruling: queueMic/syncMic moved to studio/lifecycle.ts with a want-function parameter; the laptop keeps useStudioLifecycle in StudioScreen (its camera/check/autopause parts are laptop-only).
- Task 12: Ruling: the stories screen is a view of the task scene (PocketView "stories", set by startTask through a TASK_VIEWS map in the stage store; TaskScene renders it full screen) — keeps the scene «task», so no shoot-mode voice; also touches TaskScene.tsx, which the brief does not list — costs nothing if wrong but a move to AppShell.
- Task 12: Ruling: usePocketLifecycle does not open the task card over a task's own screen (isTaskScreen) — folding away stops the take, so «recording» alone would not hold the screen after 30 min and the unsaved story would be lost.
- Task 12: Ruling: a listening voice session is paused when the stories screen opens (before the camera starts, since a pausing session turns the camera off); its own microphone opens at screen open and closes on exit; a refused microphone records without sound with a line — design says only «голос и микрофон суфлёра не включаются».
- Task 12: Ruling: no camera or no MediaRecorder on stories → the phrase stays on screen with «Камера недоступна — сними сторис в Instagram по этому тексту», the button disabled — the design names no fallback for stories.
- Task 12: Ruling: «переснять» and ✕ ask about an unsaved story as in §4; ✕ goes back to the task card; «→» goes to the next unshot story after the current one; the prototype's ‹ is left out (no meaning for a standing phrase), ⟲ is kept before a take.
- Task 13: Ruling: the heard phrase shows on «Записала» (the new idea's row, lit), not under the circle — the server sends no transcript on idea turns (task 2); under the circle «Записываю…» while the server works, then the note — cost if wrong: the blogger sees her words one screen later.
- Task 13: Ruling: TurnOutcome also carries `error: string | null` (network/unknown when the turn did not get through) — the idea screen tells empty / full / failed apart; idea turns put no errors in the chat or toasts — cost if wrong: none outside idea turns.
- Task 13: Ruling: listenForIdea returns Promise<boolean> (false: no microphone → the screen opens the field), cancelIdea returns a Promise, and the idea screen's microphone changes run one after another in a queue — a quick «Написать» → «Сказать голосом» must not give the walkie-talkie back after the new start — cost if wrong: none.
- Task 13: Ruling: the idea screen turns walkie-talkie off for its visit and gives it back on leaving or «Написать» (as the reel recorder) — «Закончишь — просто замолчи» needs the VAD — cost if wrong: a walkie user's noisy room may send a phrase (the server answers «empty», the screen asks again).
- Task 13: Ruling: typing an idea uses a field on the idea screen itself (the prototype's keyboard button), not the chat sheet (§6 says «поле ввода в шторке чата») — a chat-sheet idea would mix the conversation and the bank — cost if wrong: one more input place.
- Task 13: Ruling: after «Записала» ✕ is «Готово» (the task is done, as the reel); failed or a used-up voice limit → «Не получилось записать. Попробуй ещё раз или напиши текстом.» with «Слушать» / «Написать»; a full box → «Открыть копилку» (the scripts scene) — cost if wrong: small.
- Task 13: Ruling: the idea bank is read with «Сценарии» (useContentSync), deleteIdea drops the row at once before the reread, ages («только что», «вчера», «N дня назад») use the content owner's timezone; «Записала» shows the new idea first even when the reread is late (count +1 then) — cost if wrong: a stale count for a moment.
- Task 14: Ruling: PlaceView takes `onSaved(name)` / `onClose()` and is a fixed overlay, so the task scene (view `place` → «Дело сделано») and the places scene («Найти новое место» → a toast, back to the list) both use it — the brief named only `PlaceView` — cost if wrong: none.
- Task 14: Ruling: RearViewfinder owns the camera: it pauses an active voice session first (a pausing session turns the camera off, F-26), opens the back camera and stops it on close; no camera → the browser's camera message over the black screen — cost if wrong: the conversation pauses while a place or food is shot.
- Task 14: Ruling: on a phone the places scene drops the old front-camera form and its hint for the «Найти новое место» button; the laptop keeps them — cost if wrong: a phone user cannot save the front camera's view as a place.
- Task 14: Ruling: a look refused for a break (paused / cap_reached) or any error but rate_limited shows the failed sheet («Назови место и сохрани»), saving still works; a name from a new look replaces the field only when not empty — cost if wrong: no «Перерыв» screen over the viewfinder.
- Task 15: Ruling: «осталось N ккал» shows only when the answer's ration has coaching on, `soft` is false and `remaining` is not null; the client adds nothing up (several dishes are listed one by one, no total) — §10.3: every number comes from the server — cost if wrong: no sum of a multi-dish photo on the sheet.
- Task 15: Ruling: «Поправить» also marks the food task done (the dishes are logged) before opening the ration scene; after the sheet ✕ is «Готово»; check_failed, a break or no frame → «Не получилось посмотреть. Сфоткай ещё раз.» and the viewfinder stays — cost if wrong: a fix-up visit counts as a done task.
- Task 15: Ruling: the chip stays «задняя камера» (the prototype's «задняя камера · еда» dropped) and the keyboard / flip buttons of prototype screen 12 are not built — typing food is the existing chat and ration scene; the back camera is the point — cost if wrong: two buttons of the prototype missing.
- Task 16: Ruling: the three blog rows («Ниша и тон», «Мой Instagram», «Утренние темы в Telegram») all toggle the one row "blog" and the ContentProfileForm opens under the third — SettingsRow has one "blog" and the form is one form — cost if wrong: the form opens a row lower than the tapped one.
- Task 16: Ruling: AccountSection became the account rows (privacy link, «Выйти», «Удалить аккаунт» with the same confirm) without its own heading; MemoryFacts/DaySummaries got `bare` to drop theirs inside a row — the group heading says it once — cost if wrong: none outside the page (AccountSection is used only here).
- Task 16: Ruling: both names are checked 1–40 after trim in the field (display_name too, though the server allows null) — design §16 says 1–40 for both rows — cost if wrong: the blogger cannot clear how Efi calls her (falls back to first_name only via the server).
- Task 16: Ruling: voice_preview errors: rate_limited → «Слишком часто — попробуй через пару минут»; any other code (monthly cap, paused) → «Не получилось включить голос. Попробуй ещё раз.» — the design names only the hourly limit — cost if wrong: at the monthly cap the toast does not say why.
- Task 16: Ruling: on the page every switch (walkie, coaching) and the accent show «Не сохранилось, попробуй ещё раз» when the save fails — the design asks it for the menu's quick switches; the page shares them — cost if wrong: one more toast.
- Task 16: Ruling: the page wears the stage's tokens (laptop's dark scene); the light menu sheet (task 17) remaps them with a `.on-light` wrapper — one content, two frames — cost if wrong: an inner form's colour that does not use the tokens would look off in the sheet.
- Task 16: Ruling: the walkie hint is the design's «Говорю, пока держу кнопку — для шумных мест» (not the old «Говоришь, пока держишь волну или пробел…») — design §16 wording — cost if wrong: laptop users lose the «пробел» mention.
- Task 17: Ruling: added `openSettings(row?)` to the stage store beside the brief's `openMenu` — phone: the sheet's settings page on that row; laptop: the settings scene with that row open (SettingsScene reads `settingsRow`); `setScene("settings")` = `openSettings()`; ResearchScene «Изменить список» now opens the competitors row — the e2e and a blogger expect the list there, and on a phone the scene no longer exists — cost if wrong: one more store action.
- Task 17: Ruling: opening the sheet on the settings page (voice «открой настройки», «Голос Эфи») also stamps `menuOpenedAt`, so the dot goes off — the sheet is the menu — cost if wrong: a blogger who only ever opened settings by voice loses the hint where the menu is.
- Task 17: Ruling: menu values — task none, places none when there are none (design), the other scenes keep the laptop's values including «пусто» (design says «как сейчас»); NavList's value code and press handling were moved to `useSceneValue()`/`goToScene()` and shared — cost if wrong: «пусто» chips in the phone menu look busy.
- Task 17: Ruling: the research data is refreshed when the settings page opens in the sheet (useResearchSync watches `menuOpen && menuPage === "settings"`), as it is for the laptop's settings scene — the competitors' count would be stale otherwise — cost if wrong: one more read per opening.
- Task 17: Ruling: «Голос Эфи» and the settings titles keep the name «Эфи» even after the assistant is renamed — like the existing «Что Эфи помнит»; Russian declension of a free name is not done — cost if wrong: a renamed assistant still reads «Эфи» in two labels.
- Task 18: Ruling: the mock's place_check and food_photo answer with the server's own mock look and guess (_shared/place-check.ts, food-photo.ts), not the brief's «Здесь свет хороший» / cells 3 and 5 — parity with SERVICES_MODE=mock, as frame_check already does — cost if wrong: e2e expects the shared texts; changing the server mock changes the e2e.
- Task 18: Ruling: Step 2 (watch pocket.spec fail on the old mock) was not run before the mock was extended; its first run came after Step 3 and failed 4/4 on app defects, not on the mock — cost if wrong: no proof the spec fails without the mock routes (the old mock's missing stories route did break content/studio/research e2e in the baseline run).
- Task 18: Ruling: the mock's session lives two days and the lunch test signs in by the real clock, then fixes the page clock at 13:00 Bishkek and reloads — the sign-in code lives minutes by the real clock — cost if wrong: none for the app; test-only.
- Task 18: Ruling: e2e checks a saved video by its downloaded size, not its name — headless Chromium on Linux turns a non-ASCII download name into «download»; the name stays covered by videoFileName's unit test — cost if wrong: a broken file name on a desktop download would pass e2e.
- Task 18: Ruling: after the first reel the task scene offers the next ready script (§3 order); the e2e uses «другое дело» to reach the stories — cost if wrong: none; it follows the spec's table.
- Task 18: Ruling: four app defects the e2e found are fixed in this task, each with a unit test watched RED first: usePocketData waits for the content owner (cold start stuck on «Подбираю дело…»); startCamera/stopCamera take a generation so an overtaken start stops its own stream and answers false (the capture video lost its stream, so place/food frames were null), and the studio ignores a camera answer after it closed; the record and story buttons are disabled until the camera stream exists; PhoneRecorder reads «from task» once (StrictMode cleanup cleared it) — cost if wrong: an overtaken startCamera now answers false; callers without an alive check could read that as «no camera» (PhoneRecorder/StoryRecorder/RearViewfinder check alive; the studio now checks gone).
- Task 18: Ruling: content.spec's phone teleprompter test runs without MediaRecorder (the fallback teleprompter scene); a phone that records opens the recorder (pocket.spec), a laptop the studio — cost if wrong: the fallback is the only path left to the old shoot scene on a phone; its voice commands stay covered there.
- Task 18: Ruling: research.spec opens the «Конкуренты» row on the settings page before the list, voice.spec finds the switch as «Рация» — the settings page keeps lists under rows (Task 16) — cost if wrong: none; test selectors.
- Task 19: Ruling: design §15's «§6: таблицы ideas, stories, topics.idea_id» read as §8 (the schema); §6 got the studio/ and pocket/ folders in the tree — §6 is the stack and the repository tree — cost if wrong: none, both are in SPEC.
- Task 19: Ruling: new SPEC items get letter numbers (F-11a, F-26a, F-39a–c, F-40a, F-42c) instead of renumbering — old numbers are cited in code, tests and reports — cost if wrong: none.
- Task 19: Ruling: policy date set to 6 декабря 2026 (today) — the deploy day is the owner's; the report says to change `updated` if the landing goes out another day — cost if wrong: a date a day or two off.
- Task 19: Ruling: the policy's new lines use forms without gender (the page mixes «ты сам» and none) — cost if wrong: none.
- Task 19: Ruling: `pnpm test:all` run as its parts: typecheck, Vitest, pgTAP via runuser (container), Deno with --no-check — typed `pnpm test:fn` has the same 6 pre-existing TS2322/TS2769 errors as the branch base (auth.ts, three old voice-turn tests) — cost if wrong: none new; the errors predate this branch.
- Final: Ruling: re-graded reviewer's Minor 5 (soft-mode «осталось» hidden only by the client in food_photo) to Important — CLAUDE.md forbids calorie/safety decisions only on the client and §10.3 is mandatory; sent back to the same reviewer to fix with a failing test first — cost if wrong: one more small server change and test.
- Final: Ruling: re-graded reviewer's Minor 7 (60 s autopause during a phone take silently ends the video's sound) to Important — a silent b-roll stretch in a ≤3-min take is normal and the loss is the blogger's content, unnoticed — sent back to the same reviewer to fix with a failing test first — cost if wrong: a session that stays open longer while a take records.
- Final: Ruling: the reviewer's commit carries a Co-Authored-By line naming its own model, not the session's — the attribution is accurate and the commit is the reviewer's; not amended — cost if wrong: one trailer differs from the others.
- Final: Ruling: soft mode in the voice `ration` scene and `food_add` still returns the norm and what is left — SPEC §10.3 says «Рацион режим не трогает»; changing it is the owner's policy decision, listed in the report — cost if wrong: in the 2-hour gentle mode the ration scene still shows numbers the blogger asked for.
