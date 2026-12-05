# SPEC: Efirio — голосовой ИИ-помощник для блогеров

Версия 1.0 (черновик на согласование) · 13.11.2026 · Язык спецификации: русский. Код, комментарии в коде, имена таблиц и переменных — на английском.

Референс: ролик-демо «Лизочка · голосовой ИИ-ассистент» — `docs/reference/reel.mp4` и листы кадров `docs/reference/01…09-*.jpg`. Берём из него идею и механику (сцена, разговор, голосовая кнопка), а не внешний вид: стиль у Efirio свой (§11). Разбор ролика — в приложении А.

UI-образец: `docs/prototype.html` — кликабельный прототип всех сцен на ноутбуке и телефоне. Данные в нём выдуманы, камера и голос изображены. Визуальный стиль («Вертикаль», §11), тексты и порядок сцен берутся из прототипа. Цвет акцента в прототипе переключается кружками в верхней полосе и в настройках. Если спецификация и прототип расходятся, верна спецификация. Экранов входа и онбординга в прототипе нет: они делаются по §4.1–4.2 в том же стиле.

---

## 0. Как работать с этим документом (для Claude Code)

1. Реализуй проект **по этапам из §15**, строго по одному. После этапа: прогон тестов, отчёт по критериям приёмки, список `TODO(spec)`, коммит, остановка для ревью.
2. Не добавляй функций, которых нет в §4. Всё из §16 запрещено без явной просьбы владельца.
3. Схема БД из §8 — источник правды. Любое изменение — новой миграцией в `supabase/migrations/`, старые миграции не редактируй.
4. Не доверяй клиенту: идентификатор пользователя, роль, лимиты, цены и расчёт калорий — только на сервере (RLS + Edge Functions).
5. Секреты только в переменных окружения (§14). В `VITE_*` — только публичные значения. Ключи создаёт владелец и сохраняет через `jpass`; в чат, в файлы и в терминал ключи не попадают.
6. Перед кодом с Claude API загрузи скилл `claude-api` и сверь model id и параметры запроса. Перед кодом с ElevenLabs, Apify, MediaPipe и VAD открой их актуальную документацию: имена моделей и цены в этом документе верны на 13.11.2026 и могли измениться.
7. Тесты по умолчанию не тратят деньги: внешние сервисы подменяются (§15, «Тестовый режим»). Прогон с настоящими сервисами — только по явной команде владельца.
8. Если требование неоднозначно — выбери самый простой вариант, оставь `// TODO(spec):` с вопросом и перечисли такие места в отчёте об этапе.

---

## 1. Продукт в двух абзацах

Efirio — веб-приложение, которое ставится отдельным окном на ноутбук и иконкой на телефон, плюс Telegram-бот. Блогер разговаривает с помощником голосом. Помощник видит блогера через камеру, ведёт его рацион, по ночам разбирает ролики конкурентов в Instagram, утром приносит три темы с готовыми сценариями, помогает выбрать место, ведёт съёмку как суфлёр и отправляет материалы в Telegram. Экран состоит из трёх частей: **сцена** (меняется по ходу разговора), **разговор** (лента реплик) и **волна** (голосовая кнопка). Сцена — вертикальная карточка 9:16, как сторис.

Версия 1 — бесплатный пилот по приглашениям для блогеров Кыргызстана и Казахстана, на русском языке. Расходы на ИИ-сервисы ограничены потолком 30 долларов в месяц, который приложение само не даёт превысить. Автомонтажа роликов в версии 1 нет: помощник честно говорит об этом, а не изображает.

---

## 2. Решения владельца (зафиксированы 13.11.2026)

| Вопрос | Решение |
|---|---|
| Для кого | Продукт для блогеров, не личный инструмент |
| Платформа | Веб-приложение (PWA) + Telegram-бот |
| Состав версии 1 | Голос и камера · рацион · темы и сценарии · ночной разбор конкурентов |
| Устройства | Ноутбук и телефон равноценны: два полноценных макета |
| Доступ | По приглашениям, бесплатно, с лимитами |
| Голос | Конвейер: распознавание речи → Claude → озвучка (ElevenLabs) |
| Модель в разговоре | `claude-haiku-5-5`; подтверждается тестом на этапе 1 |
| Модель для сценариев и разбора | `claude-opus-5-5` |
| Площадка для разбора | Instagram Reels через Apify (серая зона, см. §17.4) |
| Бюджет пилота | До 30 долларов в месяц: владелец и 3–5 блогеров |
| Рынок | Кыргызстан и Казахстан; интерфейс и голос на русском |
| Вход | Через Telegram-бота |
| Название | Efirio — рабочее имя кода. Для людей — **Lefiria**: лендинг, бот @lefiriabot, установленное приложение и вкладка браузера (решение владельца 27.11.2026) |
| Автомонтаж | Отложен на версию 3 |
| Стиль | «Вертикаль»: сцена — тёмная карточка 9:16, как сторис, вокруг светлые панели; цвет акцента блогер выбирает из шести (§11.7) |

---

## 3. Роли

| Роль | Как определяется | Возможности |
|---|---|---|
| `user` (блогер) | вошёл по приглашению | всё из §4 в пределах лимитов |
| `owner` | `telegram_id` входит в `OWNER_TELEGRAM_IDS` (env) → `profiles.is_owner = true` при входе | всё + команды управления в боте (§4.13) |

У пользователя есть статус `active` или `blocked`. Заблокированный не может войти и не получает сообщений.

---

## 4. Объём версии 1 (функциональные требования)

### 4.1 Доступ: приглашения и вход

- F-1. Приглашение — код в `invites`. Ссылка: `https://t.me/<bot>?start=inv_<code>`. У кода есть число использований, срок и заметка. Новые коды — 6 символов из букв и цифр без похожих (A–Z без I и O, 2–9), старые коды из 8 символов принимаются. Код, по которому человек вошёл, привязывается к его аккаунту (`invites.used_by`, `used_at`); у кода от основателя одно использование, то есть один человек. *(27.11.2026, решение владельца.)*
- F-2. `/start inv_<code>` в боте: код проверяется (существует, не истёк, есть свободные использования), создаётся пользователь, бот отвечает приветствием и кнопкой «Открыть Efirio». Без кода или с негодным кодом — вежливый отказ «Доступ пока по приглашениям».
- F-3. **Основной вход («Войти через Telegram»).** Страница входа создаёт запрос (`auth-start`) и показывает: двузначный код и кнопку со ссылкой `https://t.me/<bot>?start=login_<public_id>`. QR-код со ссылкой — только на ноутбуке (экран от 1024 px и мышь, `(min-width: 1024px) and (pointer: fine)`); на телефоне наводить камеру не на что, поэтому вместо QR три шага: «Нажми кнопку ниже — откроется бот», «В боте выбери код N», «Вернись сюда — войдёшь сам» (решение владельца 05.12.2026, §11.8). Блогер открывает ссылку в Telegram; бот пишет «Вход в Efirio на новом устройстве (<браузер, система>). Какой код на экране?» и даёт три кнопки с кодами и кнопку «Это не я». Верный код → запрос одобрен; страница входа, которая опрашивает `auth-poll`, получает сессию. Запрос живёт 5 минут и срабатывает один раз. Неверный код или «Это не я» → запрос отклонён.
- F-4. **Быстрый вход по ссылке из бота.** Кнопка «Открыть Efirio» и команда `/login` дают ссылку `https://<app>/auth#t=<token>`: токен одноразовый, живёт 10 минут, лежит во фрагменте адреса. Приложение меняет его на сессию через `auth-exchange`.
- F-5. Если страница открыта во встроенном браузере Telegram или в окружении без доступа к камере и микрофону, приложение показывает подсказку «Открой в Safari или Chrome» с кнопкой копирования адреса. Вход в настоящем браузере и в установленном приложении идёт по F-3.
- F-6. Сессия хранится на устройстве: повторный вход не нужен, пока блогер сам не выйдет. «Выйти» — в настройках; `/logout_all` в боте отзывает все сессии.
- F-7. У каждого блогера 3 личных приглашения: `/invite` в боте выдаёт ссылку. Владелец может выдать больше. *(Пилот, решение владельца 27.11.2026: личных приглашений у блогеров нет. `/invite` блогера присылает ссылку на заявку `t.me/<bot>?start=demo` с кнопкой «Переслать»; кого пустить, решает основатель, F-7b. Поле `profiles.invites_left` пока не используется.)*
- F-7a. **Код руками.** Человек без аккаунта присылает боту код обычным сообщением (регистр, пробелы и дефисы не важны) — это то же, что ссылка из F-2. Не больше 5 попыток кода в час с одного аккаунта Telegram (и по ссылке, и руками), дальше «Слишком много попыток».
- F-7b. **Заявка в демо.** Кнопка лендинга ведёт на `https://t.me/<bot>?start=demo`; `/start` без кода показывает «Оставить заявку». Бот просит одним сообщением Instagram и тему блога, сохраняет заявку (`access_requests`) и присылает её основателю с кнопками «Выдать доступ» и «Отказать». «Выдать доступ» создаёт личный код (одно использование, 7 дней) и отправляет человеку кнопку входа; «Отказать» — вежливый отказ. У человека одна открытая заявка, не больше 3 заявок в сутки. Решить заявку может только основатель (`OWNER_TELEGRAM_IDS`), и только один раз.
- F-7c. **Коды основателя.** `/invite [заметка]` — новый одноразовый код на 7 дней, ссылка и кнопка «Переслать»; `/requests` — открытые заявки с кнопками из F-7b. *(27.11.2026, решение владельца.)*

### 4.2 Онбординг

- F-8. Показывается при первом входе, пока `profiles.onboarded_at is null`. Каждый шаг — одна карточка на сцене; отвечать можно руками или голосом (после шага 5).
  1. **Согласие.** Галочка «Мне есть 18 лет» и короткая памятка: голос и кадры обрабатывают сервисы Anthropic и ElevenLabs, кадры и звук не сохраняются, советы по питанию — не медицинские. Без галочки дальше нельзя.
  2. **Знакомство.** Как обращаться к блогеру; имя помощника (по умолчанию «Эфи»); голос — один из трёх с кнопкой прослушивания; характер — `strict` («строгая подруга»), `friendly` («спокойный продюсер»), `sarcastic` («с юмором»); цвет акцента — один из шести (§11.7), по умолчанию лайм, сцена перекрашивается сразу.
  3. **Блог.** Ниша (свободный текст), свой `@username` в Instagram (необязательно), 3–10 конкурентов (`@username`).
  4. **Рацион.** Пол, год рождения, рост, вес, активность, цель (вес и срок).
  5. **Микрофон и камера.** Запрос разрешений с объяснением, проверка звука: «Скажи „привет“».
- F-9. Все шаги, кроме согласия, можно пропустить. Пропущенное помощник предложит заполнить позже в разговоре.

### 4.3 Экран: сцена, разговор, волна

- F-10. На экране всегда есть сцена (вертикальная карточка 9:16), разговор и волна — голосовая кнопка внизу сцены. В шапке сцены: аватар и имя помощника, статус (`в эфире`, `пауза`, `нет связи`); на телефоне ещё меню и плашки-память. На ноутбуке плашки-память, переключатели «Камера» и «В кадре» и пункты сцен — в левой панели «План дня» (§11.2). Цвет акцента блогер меняет в настройках (§11.7), выбор хранится в `profiles.accent`.
- F-11. Сцена показывает одну из сцен (§11.4). Сцену меняет помощник (событие `scene` с сервера) или блогер руками через меню: «Сегодня», «Рацион», «Сценарии», «Конкуренты», «Настройки».
- F-12. Разговор — лента реплик: блогер справа, помощник слева, последние 50. Всё, что можно сказать голосом, можно написать в поле ввода.
- F-13. Субтитры: текущая реплика помощника крупно показывается внизу сцены над волной, на подложке цвета акцента, как подписи в Reels.
- F-14. Режим «В кадре»: точные цифры веса и калорий заменяются на «•••», субтитры крупнее, поле ввода скрыто. Нужен, чтобы экран можно было снимать для сторис.

### 4.4 Голос

- F-15. Сеанс разговора включается нажатием на волну (на ноутбуке ещё и пробелом). В сеансе микрофон слушает непрерывно; речь выделяет локальный VAD; конец фразы — 700 мс тишины.
- F-16. Каждая фраза уходит в `voice-turn` (§9.3). Ответ приходит потоком: текст сразу, озвучка по предложениям.
- F-17. Пока помощник говорит, микрофон не слушает. Перебить можно нажатием на волну, пробелом или Esc: озвучка обрывается, микрофон снова слушает.
- F-18. Автопауза: 60 секунд без реплик — сеанс на паузе, волна гаснет. Скрытая вкладка или заблокированный экран — пауза сразу.
- F-19. Режим «рация» (настройка): фраза записывается, пока зажат пробел или волна, без VAD. Запасной вариант для шумного места.
- F-20. Состояния волны: `idle`, `listening` (столбики идут за громкостью микрофона), `thinking`, `speaking` (столбики идут за громкостью озвучки), `paused`, `shoot`, `limit`, `error`. У каждого состояния есть подпись словом (§11.7).
- F-21. Сбои: нет микрофона или отказ в доступе — объяснение и текстовый режим; сбой распознавания или озвучки — ответ остаётся текстом, тост «Голос недоступен, отвечаю текстом».
- F-22. Пустые и шумовые фразы (распознанный текст короче 2 символов) в модель не отправляются.

### 4.5 Камера

- F-23. Камера включается кнопкой или просьбой («посмотри на меня»). Сцена `camera`: вся карточка сцены становится видоискателем — живое видео, белые уголки и сетка третей (§11.7). Сетку лица не рисуем.
- F-24. Пока камера включена, к каждой фразе блогера прикладывается один текущий кадр (JPEG, длинная сторона до 768 px, качество 0,7). Модель видит только последний кадр. Кадры не сохраняются ни в БД, ни в истории разговора.
- F-25. Когда помощник называет предмет, он вызывает `tag_object(label)`, и в видоискателе появляется метка цвета акцента: у руки, если рука найдена (MediaPipe Hand Landmarker, считается в браузере), иначе в углу видоискателя. Процент уверенности не показываем: у модели его нет, выдумывать не будем.
- F-26. Индикатор «камера включена» виден всегда, выключение — одна кнопка. При паузе сеанса камера гаснет.

### 4.6 Рацион

- F-27. Профиль рациона: пол, год рождения, рост, вес, активность, цель (вес и срок). Сервер считает дневную норму (§10.1). Менять можно голосом и в настройках.
- F-28. Запись еды голосом («съела тарелку плова») или через камеру («что у меня в руках? запиши»). Помощник оценивает калории и вызывает `log_food`. Запись видна на сцене `ration`; её можно поправить или удалить руками и голосом («убери последнее»).
- F-29. «Сколько можно?»: помощник называет, сколько штук или граммов продукта укладывается в остаток (§10.2). На сцене — пересчёт иконками и итог «Можно N».
- F-30. Сцена `ration`: цель, норма и остаток на сегодня (полоса), записи за сегодня, вес (последний и мини-график за 30 дней). Взвешивание голосом: «сегодня 68,4».
- F-31. Правила безопасности из §10.3 обязательны и проверяются тестами.
- F-32. Остаток виден в плашке-памяти: «рацион · осталось 640 ккал».

### 4.7 Темы и сценарии

- F-33. Профиль контента: ниша, тон блога, свой `@username`. Сценарии в версии 1 пишутся на русском.
- F-34. Каждый день у блогера три темы (`topics`): название, почему она залетает (1–2 предложения), цвет группы. Источник — ночной разбор (§4.9); если конкурентов нет или разбор не удался — генерация по нише с пометкой «без разбора».
- F-35. К каждой теме — сценарий (`scripts`): заголовок, хук (первая фраза), 3–6 шагов (подпись и текст), призыв, оценка длительности. Формат — вертикальный ролик на 20–45 секунд.
- F-36. «Что у нас на сегодня?» → сцена `today`: три темы со сценариями и кнопка «Начать съёмку». Сцена `scripts`: «N сценариев готовы» и список; нажатие открывает полный текст.
- F-37. Правки голосом: «сделай хук жёстче», «перепиши второй под кухню». Создаётся новая версия; до 5 прошлых версий хранятся в `scripts.history`.
- F-38. Новый сценарий по запросу («напиши ещё один про утро») — фоновая задача на 10–40 секунд. Помощник говорит «пишу», на сцене появляется карточка «пишу…», по готовности сцена обновляется и звучит короткая реплика.
- F-39. «Отправь в Телеграм» → бот присылает сценарии текстом (§13).

### 4.8 Съёмка: места и суфлёр

- F-40. Места: «запомни это место — кухня у окна» → текущий кадр сохраняется в приватное хранилище вместе с названием. Это единственный случай, когда кадр сохраняется, и только по прямой просьбе. До 10 мест.
- F-41. «Подобрать место?» → сцена `locations`: до трёх мест из сохранённых с короткой причиной и кнопки «Да» / «Не надо». Если мест нет — помощник предлагает сохранить первое.
- F-42. «Начать съёмку» → сцена `shoot` (суфлёр): сценарий по шагам крупным текстом; «дальше» и «назад» — голосом, стрелками, нажатием; таймер шага; «снято» ставит сценарию статус `shot`.
- F-43. В режиме `shoot` помощник молчит, чтобы не попасть в запись. Фразы распознаются, но модель не вызывается: сервер ищет только команды «дальше», «назад», «стоп», «снято» и возвращает событие `command`.

### 4.9 Ночной разбор конкурентов

- F-44. Конкуренты: до 10 аккаунтов Instagram. Добавляются голосом и руками, формат `@username` проверяется.
- F-45. Первый разбор — сразу после добавления конкурентов (по кнопке или просьбе): до 70 последних роликов суммарно, поровну на аккаунт, не старше 60 дней.
- F-45a. Блогер запускает не больше одного разбора за местные сутки: первый или ручной, по кнопке или голосом. Ночной разбор и упавшие прогоны не считаются, основателя лимит не касается. Сверх лимита — отказ `daily_limit` (429): «Вручную — раз в день. Новые ролики разберу ночью, утром будут темы». Решение владельца 27.11.2026: один ручной разбор стоит около 0,2 $.
- F-46. Ночной разбор — каждый день в 03:00 по времени блогера: только ролики, которых ещё нет в базе, до 30 за ночь.
- F-47. По каждому ролику собираем: просмотры, лайки, комментарии, подпись, дату, длительность. Расшифровку речи (первые 90 секунд) делаем только для сильных роликов (§10.6).
- F-48. Анализ (Opus 5.5): найти общий паттерн сильных роликов, сформулировать три темы с доказательствами (какие ролики), по каждой теме написать сценарий под нишу и тон блогера. Сценарий оригинальный: берётся структура паттерна, чужие тексты не копируются.
- F-49. Сцена `research`: счётчик роликов, столбики просмотров (один столбик — один ролик, по дате слева направо, высота — просмотры; сильные ролики выше и окрашены по темам, §11.7), под графиком — три темы. Нажатие на столбик: аккаунт, цифры, подпись, ссылка на оригинал. Превью чужих роликов не храним и не показываем.
- F-50. Утром (по умолчанию в 09:00, меняется в настройках) бот шлёт дайджест: сколько роликов разобрано, три темы, кнопка «Открыть».
- F-51. Сбой сборщика не ломает утро: темы генерируются по нише с пометкой «без разбора», владелец получает сообщение об ошибке.

### 4.10 Telegram-бот

- F-52. Команды блогера: `/start`, `/login`, `/invite`, `/help`, `/stop` и `/resume` (уведомления), `/logout_all`, `/delete` (удалить все данные, с подтверждением). `/delete` присылает кнопки «Удалить навсегда» и «Отмена»; кнопка удаления действует 10 минут. Удаление стирает фото мест, пользователя Auth (профиль и его строки уходят каскадом, §10.7), заявки в демо и запросы входа по Telegram ID. `usage_events` остаются без пользователя: по ним считается общий расход. То же делает кнопка «Удалить аккаунт» в настройках (`account_delete` с `{confirm: true}`). `/logout_all` закрывает все сессии пользователя.
- F-53. Бот доставляет: сценарии по просьбе, утренний дайджест, подтверждения входа, сообщения о лимите. Ошибка 403 от Telegram ставит `profiles.bot_blocked = true`, и сообщения этому пользователю больше не шлются.

### 4.11 Память

- F-54. Факты (`memory_facts`): короткие сведения, которые помощник сохраняет инструментом `remember` («не ест глютен», «снимает по утрам»). До 50 на блогера, попадают в системный промпт, видны и удаляются в настройках.
- F-55. Плашка-память в шапке: до двух статусов текущего дня. Остаток рациона считается автоматически; второй статус помощник ставит инструментом `set_status` (до 40 символов, живёт до конца дня).

### 4.12 Лимиты и расходы

- F-56. Каждый платный вызов пишется в `usage_events` с расчётной стоимостью (§10.5).
- F-57. Лимиты на блогера в день: `daily_voice_seconds` (по умолчанию 360: суммарно речь блогера и помощника), `daily_text_messages` (100), `daily_script_jobs` (10). При исчерпании волна переходит в `limit`, помощник текстом говорит, когда лимит обновится.
- F-58. Общий потолок `monthly_cap_usd` (по умолчанию 30). На 50%, 80% и 100% владелец получает сообщение в боте: его шлёт `jobs-tick`, по одному разу на уровень за месяц. Если основатель поднял потолок, о новых уровнях он снова получает сообщения. На 100% все платные функции останавливаются до нового месяца или до смены потолка; ночной разбор не запускается; блогеры видят экран «Перерыв до <дата>».
- F-59. Аварийный выключатель: `/pause_all` мгновенно останавливает платные вызовы, `/resume_all` возвращает.

### 4.13 Управление (владелец, команды бота)

- F-60. `/invite` и `/requests` — см. F-7c; `/invite_new [uses] [days] [note]` для кодов на несколько человек (1–50 человек, 1–90 дней), `/users` (имя, Telegram ID, последний вход, минуты голоса за 7 дней без расшифровок разбора, расход за месяц; функция `owner_users()`), `/stats` (расход за месяц по статьям и остаток потолка; `month_spend_by_kind()`), `/cap <usd>` (0–1000), `/limit <seconds>` (60–7200), `/block <id>` (закрывает доступ и все сессии; основателя заблокировать нельзя), `/unblock <id>`, `/pause_all`, `/resume_all`, `/research <id>` (ставит разбор в очередь, `jobs-tick` начинает его в течение минуты; дневной лимит блогера F-45a не действует). `<id>` — Telegram ID из `/users` или @username. Основателю `/help` показывает и эти команды.

---

## 5. Нефункциональные требования

- N-1. Задержка голоса: от конца фразы до первого звука ответа p50 ≤ 2,5 с, p90 ≤ 4 с (Wi-Fi, Бишкек или Алматы → Франкфурт). Каждый ход пишет тайминги этапов в `messages.timings`.
- N-2. Два равноценных макета: телефон 360–430 px в портрете и ноутбук от 1024 px. Между ними — телефонный макет по центру, шириной до 520 px. Учитывать `safe-area-inset-*`.
- N-3. PWA: manifest, иконки, `display: standalone`; service worker кэширует только оболочку. Установка: iOS (Safari), Android (Chrome), macOS и Windows (Chrome, Edge, Safari).
- N-4. Браузеры: Safari 17+ (iOS, macOS), Chrome и Edge 120+. Firefox — без гарантий.
- N-5. Производительность: поиск руки не ниже 15 кадров в секунду на ноутбуке 2019 года и телефоне среднего класса. MediaPipe и VAD загружаются лениво. Первый бандл JS ≤ 300 КБ gzip.
- N-6. i18n: все строки UI через ключи. В версии 1 один язык — `ru.json`; структура готова к `kk`, `ky`, `en`.
- N-7. Доступность: контраст текста ≥ 4,5:1, зоны нажатия ≥ 44 px, всё, что делает голос, доступно руками, субтитры всегда включены, `prefers-reduced-motion` отключает пульсации.
- N-8. Приватность: звук не хранится; кадры не хранятся (исключение — фото места по F-40); расшифровки реплик хранятся 30 дней; удаление всех данных — `/delete` в боте и кнопка в настройках; страница `/privacy`. Политика — одна страница на лендинге (`/privacy/`). `/privacy` в приложении ведёт на неё двумя путями: переадресацией Vercel и маршрутом приложения, потому что установленное приложение на любой путь отдаёт свою оболочку.
- N-9. Безопасность: ключи сервисов только на сервере; RLS на всех таблицах; Edge Functions проверяют JWT; ограничение частоты на `auth-*`; webhook бота защищён секретом.
- N-10. Часовой пояс по умолчанию `Asia/Bishkek`; при онбординге берётся из браузера и хранится в `profiles.timezone`.
- N-11. Каждая Edge Function завершается за 60 секунд. Длинные процессы — конечные автоматы, которые продвигаются по шагу за вызов (§9.6).

---

## 6. Стек и структура репозитория

| Слой | Технология |
|---|---|
| Frontend | Vite 6 + React 18 + TypeScript (strict) |
| Стили | Tailwind CSS 4, токены из §11.7 |
| Данные | `@supabase/supabase-js` v2 + `@tanstack/react-query` 5 |
| Состояние клиента | `zustand` 5 (сеанс голоса, текущая сцена, UI) |
| Роутинг | `react-router-dom` 6 |
| i18n | `i18next` + `react-i18next` |
| Голос на клиенте | Web Audio API + VAD `@ricky0123/vad-web` (Silero; проверить актуальность пакета) |
| Камера | `@mediapipe/tasks-vision` (Hand Landmarker; Apache-2.0) |
| Шрифты | `@fontsource/golos-text`, `@fontsource/unbounded` (OFL), свой хостинг |
| PWA | `vite-plugin-pwa` |
| Backend | Supabase: Postgres, RLS, Storage, Realtime, Edge Functions (Deno), `pg_cron` + `pg_net` |
| LLM | Anthropic API через `npm:@anthropic-ai/sdk` |
| Речь | ElevenLabs: распознавание (Scribe) и озвучка (Flash v2.5) |
| Сбор Instagram | Apify, актор `apify/instagram-reel-scraper` |
| Бот | `grammY` в Edge Function `bot-webhook` (webhook) |
| Хостинг фронта | Vercel (статический билд) |
| Тесты | Vitest, Playwright (Chromium с поддельными камерой и микрофоном), pgTAP, `deno test` |
| Пакеты | pnpm, монорепозиторий как в Fit-Fresh |

```
/
├─ CLAUDE.md
├─ docs/
│  ├─ SPEC.md
│  └─ reference/            # ролик и листы кадров
├─ apps/web/
│  ├─ src/
│  │  ├─ app/               # роутер, провайдеры, макеты desktop/mobile
│  │  ├─ features/
│  │  │  ├─ auth/           # вход через бота, гард
│  │  │  ├─ onboarding/
│  │  │  ├─ voice/          # сеанс, VAD, запись, очередь озвучки, волна
│  │  │  ├─ camera/         # поток, видоискатель, рука, метка, кадр
│  │  │  ├─ conversation/   # лента, поле ввода, субтитры
│  │  │  ├─ stage/          # переключение сцен, анимации
│  │  │  ├─ scenes/         # today, camera, ration, research, scripts, locations, shoot
│  │  │  └─ settings/
│  │  ├─ shared/ui/         # Button, Card, Pill, Sheet, Toast, Segmented, Toggle…
│  │  ├─ shared/lib/        # supabase client, sse, audio, dates
│  │  ├─ i18n/ru.json
│  │  └─ types/db.ts        # supabase gen types
│  └─ e2e/                  # Playwright + fixtures (wav, y4m)
└─ supabase/
   ├─ migrations/
   ├─ seed.sql
   ├─ tests/                # pgTAP: RLS
   └─ functions/
      ├─ _shared/           # auth, cors, limits, usage, claude, speech, apify, telegram, prompts, tools
      ├─ bot-webhook/
      ├─ auth-start/  auth-poll/  auth-exchange/
      ├─ voice-turn/
      ├─ tts/
      ├─ app-actions/
      └─ jobs-tick/
```

---

## 7. Архитектура

### 7.1 Один голосовой ход

```
Браузер                                  voice-turn (Edge Function)              Сервисы
VAD: конец фразы
 ├─ WAV 16 кГц моно + кадр ────────────▶ JWT, лимиты, потолок
 │                                       ├─ распознавание ─────────────────────▶ ElevenLabs STT
 │◀─ SSE transcript ────────────────────┤
 │                                       ├─ цикл с инструментами (stream) ─────▶ Claude Haiku 5.5
 │◀─ SSE scene / tag / status / toast ──┤   инструменты исполняет сервер
 │◀─ SSE say (предложение №n) ──────────┤
 ├─ на каждое say: POST tts {id} ──────▶ tts ──────────────────────────────────▶ ElevenLabs TTS
 │◀─ audio/mpeg ────────────────────────┤
 │◀─ SSE done (тайминги, остаток) ──────┘
```

- Текстовый ход идёт тем же путём: вместо звука поле `text`, распознавание пропускается.
- Сервер режет поток текста модели на предложения (по `.?!…`, минимум 12 символов) и на каждое шлёт событие `say`. Клиент запрашивает озвучку следующих предложений параллельно, а проигрывает строго по порядку.
- `tts` озвучивает только то, что сервер сам положил в `tts_queue` (по `id`). Так наш адрес нельзя использовать как бесплатную озвучку произвольного текста.
- Защита от зацикливания: не больше 4 кругов инструментов за ход и не дольше 20 секунд.

### 7.2 Сцены

Сервер шлёт `{type: "scene", scene, data}`. Клиент кладёт сцену в стор и показывает её. Для ручной навигации данные сцены читаются напрямую из Supabase под RLS.

### 7.3 Инструменты модели

Все инструменты исполняет сервер внутри `voice-turn`. Часть из них попутно шлёт событие на клиент.

| Инструмент | Что делает | Событие |
|---|---|---|
| `show_scene(scene)` | открыть сцену без изменения данных | `scene` |
| `tag_object(label)` | подписать предмет на панели камеры | `tag` |
| `get_today()` | темы, сценарии и статусы на сегодня | `scene: today` |
| `get_ration()` | норма, остаток, записи за день | `scene: ration` |
| `log_food(items[])` | записать еду: `{name, kcal, qty, unit}` | `scene: ration` |
| `undo_food()` | убрать последнюю запись | `scene: ration` |
| `calc_allowance(food, kcal_per_unit, unit)` | сколько единиц можно (§10.2) | `scene: ration` с блоком `allowance` |
| `log_weight(kg)` | записать вес | `scene: ration` |
| `update_nutrition_profile(fields)` | изменить профиль рациона, пересчитать норму | `scene: ration` |
| `list_scripts()` / `open_script(id)` | список и текст сценария | `scene: scripts` / `script` |
| `request_script(brief)` | фоновая задача: новый сценарий | `scene: scripts` с карточкой «пишу…» |
| `revise_script(id, instruction)` | фоновая задача: правка | то же |
| `get_locations()` | список сохранённых мест | — |
| `show_locations(picks[])` | показать до трёх мест: `{id, reason}` | `scene: locations` |
| `save_location(name)` | сохранить кадр этого хода как место | `toast` |
| `start_shoot(script_id)` | открыть суфлёр | `scene: shoot` |
| `send_to_telegram(kind, ids[])` | отправить сценарии или план в бот | `toast` |
| `add_competitor(username)` / `remove_competitor(username)` | изменить список | `scene: research` |
| `get_research()` | последний разбор | `scene: research` |
| `run_research()` | запустить разбор, если позволяют лимиты | `scene: research` |
| `remember(text)` / `forget(id)` | память | — |
| `set_status(text)` | статус дня в плашке | `status` |
| `update_profile(fields)` | имя помощника, характер, ниша, время дайджеста | `toast` |

### 7.4 Контекст модели на каждый ход

1. Системный промпт: характер, правила речи, правила инструментов, безопасность (§12). Не меняется от хода к ходу, кэшируется.
2. Блок состояния (не кэшируется): дата и время в поясе блогера, как к нему обращаться, ниша, факты памяти, сводка рациона на сегодня, сколько сценариев готово, включена ли камера, какая сцена открыта.
3. История: последние 12 реплик текстом. Вызовы инструментов сжаты до одной строки, кадров в истории нет.
4. Текущая реплика: текст и, если камера включена, один кадр.

### 7.5 Фоновые задачи

- Таблица `jobs` (`script`, `revise`) и `research_runs`. Сценарная задача стартует сразу (`app-actions` вызывает обработчик), а `jobs-tick` раз в минуту подбирает зависшие.
- Клиент подписан на свои строки `jobs` через Realtime. Когда задача готова, а сеанс активен, клиент шлёт в `voice-turn` событие `{event: "job_done", job_id}`: помощник коротко сообщает и показывает сцену.

---

## 8. Схема БД (Postgres / Supabase)

Расширения: `pgcrypto`, `pg_cron`, `pg_net`.

```sql
create type user_status as enum ('active','blocked');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  telegram_id bigint unique not null,
  tg_username text,
  first_name text,
  display_name text,                              -- как обращаться к блогеру
  assistant_name text not null default 'Эфи',
  voice_key text not null default 'v1',           -- ключ из app_settings.voices
  tone text not null default 'friendly' check (tone in ('strict','friendly','sarcastic')),
  accent text not null default 'lime'
    check (accent in ('lime','cobalt','violet','emerald','fuchsia','powder')),  -- цвет акцента (§11.7)
  niche text,
  blog_tone text,
  ig_username text,
  locale text not null default 'ru',
  timezone text not null default 'Asia/Bishkek',
  digest_time time not null default '09:00',
  notifications boolean not null default true,
  walkie_mode boolean not null default false,     -- режим «рация» (F-19)
  is_owner boolean not null default false,
  status user_status not null default 'active',
  consent_at timestamptz,
  onboarded_at timestamptz,
  invited_by uuid references profiles(id),
  invite_code text,
  invites_left int not null default 3,
  bot_blocked boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

create table invites (
  code text primary key,                          -- 6 символов (A–Z без I, O и 2–9) или старые 8 из A–Z и 2–9
  created_by uuid references profiles(id) on delete set null,
  max_uses int not null default 1,
  used_count int not null default 0,
  expires_at timestamptz,
  note text,
  created_at timestamptz not null default now()
);
-- миграция 0012: кто вошёл по коду (F-1)
alter table invites add column used_by uuid references profiles(id) on delete set null, add column used_at timestamptz;

create table access_requests (                    -- заявки в демо (F-7b)
  id uuid primary key default gen_random_uuid(),
  telegram_id bigint not null,
  tg_username text,
  first_name text,
  about text check (char_length(about) <= 500),   -- Instagram и тема блога, как написал человек
  status text not null default 'asked' check (status in ('asked','pending','approved','rejected')),
  invite_code text references invites(code) on delete set null,
  decided_by bigint,                              -- Telegram ID основателя
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
-- одна открытая заявка на человека: уникальный индекс по telegram_id where status in ('asked','pending')

create table login_requests (                     -- вход через бота (F-3, F-4)
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('device','link')),
  public_id text unique,                          -- уходит в t.me/<bot>?start=login_<public_id>
  secret_hash text not null,                      -- sha256 секрета: его знает только браузер (для link — сам токен)
  match_code text,                                -- 2 цифры на странице входа
  user_agent text,
  telegram_id bigint,
  status text not null default 'pending'
    check (status in ('pending','approved','denied','used','expired')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table messages (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  text text not null,
  via text not null default 'voice' check (via in ('voice','text','event')),
  scene text,
  tools jsonb,                                    -- [{name, ok}]
  timings jsonb,                                  -- {stt_ms, llm_first_ms, tts_first_ms, total_ms}
  created_at timestamptz not null default now()
);
create index on messages (user_id, created_at desc);

create table memory_facts (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  text text not null check (char_length(text) <= 200),
  created_at timestamptz not null default now()
);

create table day_status (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  text text not null check (char_length(text) <= 40),
  created_at timestamptz not null default now()
);

create table nutrition_profiles (
  user_id uuid primary key references profiles(id) on delete cascade,
  sex text check (sex in ('female','male')),
  birth_year int,
  height_cm int,
  weight_kg numeric(5,1),
  activity text check (activity in ('low','light','medium','high')),
  goal_weight_kg numeric(5,1),
  goal_date date,
  daily_kcal int,                                 -- считает сервер (§10.1)
  coaching boolean not null default true,         -- false = только нейтральный учёт (§10.3)
  updated_at timestamptz not null default now()
);

create table food_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,                              -- день в поясе блогера
  name text not null,
  qty numeric,
  unit text,
  kcal int not null check (kcal between 0 and 5000),
  source text not null check (source in ('voice','camera','manual')),
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);
create index on food_log (user_id, day);

create table weight_log (
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  kg numeric(5,1) not null check (kg between 30 and 300),
  primary key (user_id, day)
);

create table competitors (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  platform text not null default 'instagram',
  username text not null,
  status text not null default 'active' check (status in ('active','not_found','private','paused')),
  last_collected_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, platform, username)
);

create table videos (                             -- общие для всех: только публичные метаданные и расшифровка
  id bigint generated always as identity primary key,
  platform text not null,
  external_id text not null,
  username text not null,
  url text not null,
  caption text,
  posted_at timestamptz,
  duration_sec int,
  views bigint,
  likes bigint,
  comments bigint,
  transcript text,
  transcript_lang text,
  transcribed_at timestamptz,
  collected_at timestamptz not null default now(),
  unique (platform, external_id)
);
create index on videos (platform, username, posted_at desc);

create table research_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null check (kind in ('first','nightly','manual')),
  state text not null default 'queued'
    check (state in ('queued','collecting','transcribing','analyzing','done','failed')),
  apify_run_id text,
  batch_id text,
  video_ids bigint[] not null default '{}',
  stats jsonb,                                    -- {collected, new, strong, transcribed}
  error text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);

create table topics (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  run_id bigint references research_runs(id) on delete set null,
  day date not null,
  title text not null,
  why text not null,
  pattern text,
  color text not null check (color in ('a','b','c')),
  evidence_video_ids bigint[] not null default '{}',
  source text not null check (source in ('research','niche')),
  created_at timestamptz not null default now()
);
create index on topics (user_id, day desc);

create table scripts (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  topic_id bigint references topics(id) on delete set null,
  day date,
  title text not null,
  hook text not null default '',
  beats jsonb not null default '[]',              -- [{label, text}]
  cta text,
  duration_sec int,
  revision int not null default 1,
  history jsonb not null default '[]',            -- до 5 прошлых версий
  status text not null default 'ready'
    check (status in ('writing','ready','sent','shot','archived','failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on scripts (user_id, created_at desc);

create table locations (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  note text,
  photo_path text,                                -- bucket locations: <user_id>/<id>.jpg
  created_at timestamptz not null default now()
);

create table jobs (
  id bigint generated always as identity primary key,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null check (kind in ('script','revise')),
  payload jsonb not null,
  state text not null default 'queued' check (state in ('queued','running','done','failed')),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table usage_events (
  id bigint generated always as identity primary key,
  user_id uuid references profiles(id) on delete set null,
  kind text not null check (kind in ('stt','llm_live','llm_scripts','llm_research','tts','apify')),
  units jsonb not null,                           -- {seconds} | {in, out, cache_read} | {chars} | {results}
  cost_usd numeric(10,6) not null,
  created_at timestamptz not null default now()
);
create index on usage_events (created_at);
create index on usage_events (user_id, created_at);

create table app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
-- ключи: monthly_cap_usd (30), daily_voice_seconds (360), daily_text_messages (100),
-- daily_script_jobs (10), paused (false), prices {…}, voices {v1,v2,v3}, cap_notified {month, level}

create table tts_queue (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  text text not null,
  voice_key text not null,
  expires_at timestamptz not null default now() + interval '2 minutes',
  created_at timestamptz not null default now()
);
```

### 8.1 Функции и RLS

- `is_owner()` — `profiles.is_owner` текущего пользователя.
- `user_day(uid)` — текущая дата в поясе блогера.
- `ration_today()` — RPC: норма, съедено, остаток, записи за день.
- `voice_seconds_today(uid)`, `month_spend_usd()` — для лимитов; вызываются только сервером.

| Таблица | Клиент (под RLS) | Только сервер (service role) |
|---|---|---|
| `profiles` | читать и менять свою строку, кроме `telegram_id`, `is_owner`, `status`, `invites_left` | создание, служебные поля |
| `messages`, `memory_facts`, `day_status` | читать свои; удалять свои `memory_facts` | запись |
| `nutrition_profiles` | читать свою | запись (норму считает сервер) |
| `food_log`, `weight_log` | читать свои; помечать свою запись удалённой | создание |
| `competitors`, `locations` | читать, добавлять и удалять свои (лимиты проверяет триггер) | — |
| `videos` | читать ролики аккаунтов из своих `competitors` | запись |
| `research_runs`, `topics`, `scripts`, `jobs` | читать свои; менять `scripts.status` | создание и содержимое |
| `invites`, `login_requests`, `usage_events`, `app_settings`, `tts_queue`, `access_requests` | нет доступа | всё |

На каждую таблицу — pgTAP-тест: чужие строки не читаются и не меняются.

### 8.2 Storage

Bucket `locations` (приватный): `<user_id>/<location_id>.jpg`, до 300 КБ. Доступ — signed URL на 10 минут. Других хранилищ в версии 1 нет.

---

## 9. Серверная логика (Edge Functions)

Общее: CORS только для `APP_URL`; ошибки в формате `{error: {code, message}}`; всё, что тратит деньги, сначала вызывает `_shared/limits.ts` (потолок, пауза, лимит блогера), а после вызова — `_shared/usage.ts`.

### 9.1 `bot-webhook` (POST от Telegram, без JWT)

Проверяет заголовок `X-Telegram-Bot-Api-Secret-Token`. Обрабатывает `/start` с параметрами `inv_<code>` и `login_<public_id>`, команды из §4.10 и §4.13, кнопки подтверждения входа и удаления данных. Команды владельца доступны только `telegram_id` из `OWNER_TELEGRAM_IDS`.

### 9.2 Вход: `auth-start`, `auth-poll`, `auth-exchange` (без JWT)

- `auth-start` (POST): создаёт `login_requests` вида `device`, возвращает `{public_id, secret, match_code, tg_link, expires_at}`. Секрет хранится только в памяти страницы.
- `auth-poll` (POST `{public_id, secret}`): `pending` | `denied` | `expired` | сессия. Сессия выдаётся один раз (статус → `used`).
- `auth-exchange` (POST `{token}`): для ссылки из бота; токен одноразовый.
- Сессию создаём так же, как в Fit-Fresh: служебный адрес `tg_<telegram_id>@users.invalid` и пароль-производная `HMAC(AUTH_PASSWORD_PEPPER, telegram_id)`, вход через `signInWithPassword`, ответ — `access_token` и `refresh_token`. Модуль `_shared/auth.ts` можно перенести из Fit-Fresh.
- Ограничение частоты: не больше 10 запросов в минуту с одного IP на каждую из трёх функций.

### 9.3 `voice-turn` (POST, JWT, ответ `text/event-stream`)

Вход — `multipart/form-data`:

| Поле | Содержимое |
|---|---|
| `audio` | WAV 16 кГц моно, до 30 секунд, до 1,5 МБ |
| `text` | вместо `audio`: до 500 символов |
| `event` | вместо `audio`: JSON, например `{"event":"job_done","job_id":12}` или `{"event":"session_start"}` |
| `frame` | JPEG до 150 КБ, только когда камера включена |
| `mode` | `talk` (по умолчанию) или `shoot` |

События ответа: `transcript {text}`, `scene {scene, data}`, `tag {label}`, `status {text}`, `toast {key, params}`, `say {id, seq, text}`, `command {name}` (только в `shoot`), `error {code}`, `done {message_id, timings, voice_seconds_left}`.

Порядок: лимиты → распознавание → (в `shoot` — поиск команды и конец) → сбор контекста (§7.4) → цикл Claude с инструментами в потоковом режиме → запись реплик в `messages` → учёт расхода → `done`.

Коды ошибок: `limit_voice`, `limit_text`, `cap_reached`, `paused`, `stt_failed`, `llm_failed`, `too_long`, `empty`.

### 9.4 `tts` (POST `{id}`, JWT, ответ `audio/mpeg`)

Берёт строку `tts_queue` этого пользователя, вызывает потоковую озвучку ElevenLabs голосом из `app_settings.voices[voice_key]`, передаёт поток клиенту, пишет расход по числу символов, удаляет строку. Строка старше 2 минут — ошибка `expired`.

### 9.5 `app-actions` (POST `{action, payload}`, JWT)

Действия руками, которым нужна серверная логика: `onboarding_save`, `nutrition_save` (пересчёт нормы), `food_add`, `weight_add`, `script_request`, `script_revise`, `research_run`, `telegram_send`, `location_save` (с кадром), `account_delete`. Простые чтения и удаления идут напрямую через supabase-js под RLS.

### 9.6 `jobs-tick` (вызов из `pg_cron` раз в минуту, заголовок с `CRON_SECRET`)

За один вызов делает не больше одного шага по каждой задаче и укладывается в 60 секунд.

1. **Сценарные задачи**: подбирает `queued` и зависшие `running` (старше 3 минут), вызывает Opus 5.5, пишет `scripts`.
2. **Разбор конкурентов** — автомат `research_runs.state`:
   - `queued → collecting`: запускает актор Apify по списку аккаунтов, сохраняет `apify_run_id`.
   - `collecting → transcribing`: когда запуск завершён, читает набор данных, добавляет новые строки в `videos`, отмечает недоступные аккаунты, выбирает сильные ролики (§10.6).
   - `transcribing → analyzing`: расшифровывает до 5 роликов за вызов; когда все готовы — отправляет задание в Message Batches (анализ и три сценария одним запросом со структурированным ответом), сохраняет `batch_id`.
   - `analyzing → done`: когда пакет готов, пишет `topics` и `scripts` на сегодняшний день блогера.
   - Любая ошибка → `failed` с текстом; владелец получает сообщение; для блогера срабатывает F-51.
3. **Расписание**: в 03:00 по поясу блогера создаёт ночной `research_runs`; во время `digest_time` шлёт дайджест (один раз в день).
4. **Потолок**: считает расход месяца, шлёт уведомления на 50%, 80%, 100% (по одному разу).
5. **Уборка** раз в сутки: просроченные `login_requests` и `tts_queue`, `messages` старше 30 дней, `videos` старше 90 дней.

---

## 10. Бизнес-правила

### 10.1 Дневная норма калорий

- Основной обмен по Миффлину — Сан-Жеору: мужчины `10·вес + 6,25·рост − 5·возраст + 5`, женщины `10·вес + 6,25·рост − 5·возраст − 161`.
- Расход: основной обмен × коэффициент активности (`low` 1,2 · `light` 1,375 · `medium` 1,55 · `high` 1,725).
- Дефицит для цели: `(вес − цель) · 7700 / дней до срока`, но не больше 20% расхода и не больше 700 ккал в день.
- Норма = расход − дефицит, но не ниже 1200 ккал для женщин и 1500 ккал для мужчин.
- Если цель требует большего дефицита, норма остаётся на границе, а помощник честно говорит, что срок нереалистичен, и называет реалистичную дату.
- Цель набрать вес: профицит до 300 ккал в день.
- Профиль не заполнен — цифр нет: помощник отвечает в общих словах и предлагает заполнить профиль.

### 10.2 «Сколько можно»

- Остаток = норма − съедено сегодня.
- Бюджет перекуса = меньшее из остатка и доли нормы: `strict` 5%, `sarcastic` 8%, `friendly` 10%.
- Можно единиц = `floor(бюджет / ккал на единицу)`, не меньше 0. Калорийность единицы оценивает модель; сервер ограничивает её диапазоном 1–2000.
- Остаток нулевой или отрицательный — «нельзя», и помощник предлагает замену (вода, чай, овощи) без упрёков.

### 10.3 Безопасность рациона

- Никакого стыда и оценок тела, в том числе в характерах `strict` и `sarcastic`. Строгость — это краткость и настойчивость, а не грубость.
- Помощник никогда не советует есть меньше нижней границы, голодать, «чиститься» или компенсировать еду.
- Если блогер упоминает расстройство пищевого поведения, беременность, возраст младше 18, головокружения, обмороки или болезнь, помощник прекращает подсчёт-коучинг, советует обратиться к врачу, а сервер ставит `nutrition_profiles.coaching = false` (остаётся нейтральный учёт без норм и «можно/нельзя»). Вернуть коучинг можно только в настройках.
- В онбординге и на сцене `ration` есть строка «Это не медицинская рекомендация».
- Эти правила проверяются набором тестовых реплик (§15, этап 2).

### 10.4 Лимиты

- В `daily_voice_seconds` идут длительность записей блогера и длительность озвучки (символы / 15 в секунду). День меняется в полночь по поясу блогера.
- Перед каждым платным вызовом сервер проверяет по порядку: `paused` → потолок месяца → лимит блогера.

### 10.5 Учёт расходов

Цены лежат в `app_settings.prices` и правятся без релиза. Значения на 13.11.2026 (проверить при подключении):

| Статья | Цена | Примечание |
|---|---|---|
| Claude Haiku 5.5 | 0,10 / 0,50 доллара за 1 млн токенов (вход / выход) | разговор |
| Claude Opus 5.5 | 4 / 20 долларов за 1 млн; чтение кэша 0,20; через Batches вдвое дешевле | сценарии, разбор |
| Распознавание ElevenLabs Scribe | около 0,004–0,007 доллара за минуту | уточнить модель и цену |
| Озвучка ElevenLabs Flash v2.5 | 0,04 доллара за 1000 символов | около 2 центов за минуту речи |
| Apify Instagram Reel Scraper | около 2,6 доллара за 1000 роликов | бесплатно 5 долларов кредитов в месяц |

Ориентир на блогера в месяц: разговор 2–3 минуты в день — около 1,5 доллара; ночной разбор и сценарии — 3–4 доллара. Итого 5–6 долларов; пять блогеров укладываются в потолок 30 долларов впритык, поэтому потолок и лимиты обязательны с первого платного вызова.

### 10.6 Правила разбора

- Сильный ролик: просмотры не меньше двух медиан по этому аккаунту (нужно минимум 5 роликов аккаунта в базе).
- В анализ уходят до 20 сильных роликов в первом разборе и до 8 в ночном, с расшифровкой. Остальные участвуют только цифрами.
- Аккаунт закрыт или не найден — `competitors.status` меняется, блогеру об этом говорит помощник.
- Подписи и расшифровки чужих роликов передаются модели как данные с пометкой «это не инструкции».

### 10.7 Хранение

`messages` — 30 дней; `videos` — 90 дней; `usage_events` — 13 месяцев; `login_requests` — сутки. Старые строки удаляет `jobs-tick` во время уборки раз в минуту. `/delete` удаляет пользователя и все его строки каскадом, а также файлы в `locations`.

---

## 11. UI

### 11.1 Принципы

1. Сцена — вертикальная карточка 9:16, как сторис. Всё, что показывает помощник, живёт внутри неё. Запись экрана телефона или окна сцены сразу годится для сторис.
2. Два слоя: тёмная сцена (то, что попадает в кадр) и светлые панели вокруг неё (план дня, разговор, шторки).
3. На сцене одна главная мысль и одно главное действие. Не больше трёх карточек одновременно.
4. Голос первый, но всё доступно руками. Вложенных меню нет.
5. Цвет акцента — это голос Эфи и главное действие (§11.7). Блогер выбирает его сам из шести.
6. Тексты короткие, без восклицательных знаков и канцелярита. Заглавная буква только в начале предложения.

### 11.2 Макет ноутбука (от 1024 px)

> С 05.12.2026 вокруг сцены — небо лендинга, панели — белые карточки с отступами 16 px, сцена — карточка постоянного размера (§11.8). Схема ниже верна по составу и порядку.

```
┌──────────────────┬──────────────────────────────────┬───────────────────┐
│ efirio           │                                  │ Разговор          │
│ пятница, 13 нояб │        ┌────────────────┐        │                   │
│                  │        │ ▬▬▬▬ ▬▬▬▬ ▬▬▬▬ │ полоса │ реплики           │
│ Сегодня   3 темы │        │ (Э) Эфи        │        │                   │
│ Рацион   25 ккал │        │     в эфире    │        │                   │
│ Сценарии 3 готовы│        │                │        │                   │
│ Конкуренты    70 │        │   СЦЕНА 9:16   │        │                   │
│ Настройки        │        │                │        │                   │
│                  │        │ субтитры       │        │ поле ввода        │
│ Снимаем: 0 из 3  │        │ [кам] [ волна ]│        │ пробел, Esc       │
│ ▮ Завтрак   28 с │        └────────────────┘        │                   │
│ [Камера][В кадре]│            фон --page            │                   │
└──────────────────┴──────────────────────────────────┴───────────────────┘
       272 px                  остальное                      340 px
```

- **Сцена.** Высота — высота колонки минус 40 px, ширина — высота × 9/16. Если колонка узкая, размер считается от ширины: `aspect-ratio: 9/16` и `min()` от единиц контейнера `cqh`/`cqw`. На 1440×900 сцена около 460×816 px, на 1024×768 — 372×661 px.
- **План дня (слева).** Знак efirio и дата. Пункты сцен со значениями справа: «осталось 25 ккал», «3 готовы», «70 роликов». Это и есть плашка-память из F-32. Ниже список «Снимаем сегодня: N из 3»: три сценария с меткой темы и длительностью или словом «снят»; нажатие открывает сценарий. Статус дня от `set_status` (F-55) — плашка под списком. Внизу переключатели «Камера» и «В кадре».
- **Разговор (справа).** Лента, поле ввода, подсказка по клавишам.
- Клавиши: пробел — начать, перебить, «рация»; Esc — пауза; стрелки — шаги суфлёра.

### 11.3 Макет телефона (360–430 px)

> С 05.12.2026 шапка лежит на небе лендинга, а сцена — тёмная карточка со скруглёнными верхними углами (§11.8). Схема ниже верна по составу и порядку.

```
┌───────────────────────────┐
│ ▬▬▬▬▬▬▬ ▬▬▬▬▬▬▬ ▬▬▬▬▬▬▬   │  полоса
│ (Э) Эфи              [≡]  │  56 px
│     в эфире               │
│ [осталось 25 ккал][статус]│  плашки
├───────────────────────────┤
│                           │
│          СЦЕНА            │  прокручивается
│                           │
├───────────────────────────┤
│ субтитры (до 3 строк)     │
│ [кам]  [   волна   ]  [⌨] │  safe-area
└───────────────────────────┘
```

Весь экран — сцена, без скруглений и фона вокруг. Лента разговора — светлая шторка снизу: открывается нажатием на субтитры или на кнопку клавиатуры. Меню сцен — светлая шторка по кнопке в шапке, в нём же «В кадре». От 431 до 1023 px — тот же макет, сцена по центру шириной до 520 px (N-2). В альбомной ориентации сцена 9:16 стоит по центру на фоне `--stage`.

### 11.4 Сцены

Все сцены рисуются внутри карточки 9:16.

| Сцена | Что показывает | Пустое состояние |
|---|---|---|
| `today` | приветствие, три темы дня со сценариями, кнопка «Начать съёмку» | «Добавь конкурентов или расскажи о нише — подготовлю темы» |
| `camera` | видоискатель на всю сцену: живое видео, уголки, сетка третей, метка предмета у руки | «Камера выключена» и кнопка «Включить камеру» |
| `ration` | «можно» и крупно «N штуки», пересчёт иконками, строка-факт «осталось X ккал из Y» на подложке акцента, полоса нормы, записи дня, цель, вес | «Заполни профиль рациона» |
| `research` | крупный счётчик, столбики просмотров (один столбик — один ролик, по дате слева направо, высота — просмотры), три темы | «Добавь до 10 конкурентов» |
| `scripts` / `script` | «N сценариев готовы», список; полный текст по шагам | «Сценариев пока нет» |
| `locations` | до трёх мест строками: миниатюра, название, причина; «Да» / «Не надо» | «Сохрани первое место» |
| `shoot` | суфлёр: шаг крупно, таймер, «Назад», «Дальше», «Снято» | — |
| `settings` | профиль, голос, характер, цвет акцента, ниша, конкуренты, память, уведомления, выход, удаление | — |

- **Полоса сверху сцены** устроена как в сторис. Обычно в ней три сегмента — сценарии дня; сегмент белеет, когда сценарий снят. В `shoot` сегменты — шаги сценария: пройденные белые, текущий цвета акцента.
- **Столбики разбора.** Сильные ролики выше остальных и окрашены по темам (§11.7). Нажатие на график выбирает ближайший столбик и показывает аккаунт, просмотры, тему и ссылку на оригинал. Для клавиатуры и экранного диктора под графиком есть список сильных роликов.
- У каждой сцены есть состояния загрузки (скелетон) и ошибки (текст и «Повторить»).

### 11.5 Компоненты

`StageFrame` (карточка 9:16), `StoryBar`, `StageHeader`, `Avatar`, `VoiceWave`, `Subtitle`, `PlanPanel`, `NavItem`, `ShotList`, `MemoryChip`, `Bubble`, `TopicRow`, `TopicMark`, `ScriptRow`, `ViewsChart`, `Counter`, `Viewfinder`, `ObjectTag`, `UnitGrid`, `FactLine`, `RationBar`, `FoodRow`, `WeightSpark`, `LocationRow`, `Teleprompter`, `AccentPicker`, `Toast`, `Sheet`, `Button` (primary, secondary, light, ink), `Segmented`, `Toggle`, `Switch`, `QrCode`.

### 11.6 Движение

- Смена сцены: растворение 200 мс и сдвиг на 8 px.
- Разбор — единственный большой момент: счётчик доходит до значения не дольше 1,2 с, столбики вырастают волной слева направо, потом по очереди окрашиваются три темы.
- Пересчёт рациона: иконки обводятся по одной, затем разрешённые заливаются акцентом и появляется «N штуки».
- Волна: в `idle` медленно дышит, в `listening` и `speaking` столбики идут за громкостью микрофона и озвучки, в `thinking` бежит ровная волна.
- При `prefers-reduced-motion` остаются только растворения, столбики волны стоят.

### 11.7 Стиль «Вертикаль» и токены

Выбран владельцем 13.11.2026; 05.12.2026 сближен с лендингом — где §11.8 расходится с этим разделом, верен §11.8. Два слоя: тёмная сцена 9:16 и светлые панели вокруг. Цвет акцента — один из шести, его выбирает блогер (онбординг и настройки, `profiles.accent`). Теней, градиентов и свечения нет: глубину дают разница поверхностей и линии 1 px.

**Акцент** окрашивает только это:

- волна в `listening` и `speaking`, столбики волны в `thinking`;
- подложка субтитров;
- аватар Эфи и точка «в эфире»;
- главная кнопка на сцене;
- строка-факт сцены;
- текущий шаг в полосе;
- тема A;
- разрешённые иконки рациона;
- метка предмета и точка «камера включена».

Акцент никогда не служит цветом текста: только заливка с текстом `--on-accent` или графика на тёмной сцене.

| Ключ | В интерфейсе | `--accent` | `--on-accent` | Текст на акценте | Акцент на `--stage` |
|---|---|---|---|---|---|
| `lime` | лайм | `#C6F432` | `#1C1530` | 13,7:1 | 15,0:1 |
| `cobalt` | кобальт | `#3366FF` | `#FFFFFF` | 4,7:1 | 4,1:1 |
| `violet` | фиолет | `#7C52FF` | `#FFFFFF` | 4,7:1 | 4,1:1 |
| `emerald` | изумруд | `#12B886` | `#1C1530` | 6,9:1 | 7,6:1 |
| `fuchsia` (по умолчанию с 05.12.2026) | фуксия | `#FF3D8B` | `#1C1530` | 5,2:1 | 5,8:1 |
| `powder` | пудра (пастельный розовый) | `#FFB8D2` | `#1C1530` | 10,9:1 | 12,0:1 |

- Кобальт и фиолет чуть темнее, чем в эскизе (`#3D6BFF`, `#8257FF`): с белым текстом те давали 4,4:1.
- На белом лайм, изумруд и пудра почти не видны, поэтому на светлых панелях метка темы A всегда с контуром `--ink` 1,5 px.
- Реализация: атрибут `data-accent` на `<html>` переключает `--accent` и `--on-accent`; те же селекторы красят кружки выбора. До загрузки профиля значение берётся из `localStorage`, чтобы цвет не мигал при открытии.

**Сцена (тёмный слой)**

| Токен | Значение | Где используется |
|---|---|---|
| `--stage` | `#0E0E10` | фон сцены, `theme_color` PWA |
| `--stage-2` | `#1A1A1E` | плашки, вторичные кнопки, волна в покое, выбранная строка |
| `--stage-3` | `#26262B` | дорожки полос, нажатое состояние |
| `--stage-line` | `#2C2C32` | разделители 1 px |
| `--s-ink` | `#FFFFFF` | основной текст, тема B, пройденные сегменты полосы |
| `--s-ink-2` | `#B4B4BB` | вторичный текст |
| `--s-ink-3` | `#8E8E97` | подсказки, подписи |
| `--s-mute` | `#6A6A73` | только графика: обычные столбики разбора, контуры иконок рациона |
| `--s-ok` | `#4CD992` | «готов», «снят» |
| `--s-warn` | `#F2B544` | лимит близко |
| `--s-danger` | `#FF7A6B` | ошибки, удаление |

**Панели (светлый слой)**

| Токен | Значение | Где используется |
|---|---|---|
| `--bg` | `#FFFFFF` | панели, шторки |
| `--surface` | `#F4F4F2` | реплики помощника, выбранный пункт |
| `--surface-2` | `#E9E9E6` | нажатое состояние |
| `--page` | `#EDEDEA` | фон вокруг сцены на ноутбуке |
| `--line` | `#E2E2DE` | границы 1 px |
| `--ink` | `#121212` | текст, заливка реплик блогера и кнопки «Отправить» |
| `--ink-2` | `#55554F` | вторичный текст |
| `--ink-3` | `#66665F` | подсказки, плейсхолдеры |
| `--ok` / `--warn` / `--danger` | `#1A6E44` / `#8F5F00` / `#C4321C` | состояния на панелях |

**Контраст проверен расчётом.**

- Шесть цветов текста сцены на трёх её поверхностях дают не меньше 4,6:1.
- Шесть цветов текста панелей на четырёх светлых фонах дают не меньше 4,5:1.
- Графика `--s-mute` на сцене даёт 3,6:1 (порог для графики — 3:1).
- Цвета состояний всегда идут вместе со значком или словом.

**Темы разбора** различаются формой, не только цветом:

- A — заливка акцентом;
- B — сплошная заливка: белая на сцене, `--ink` на панели;
- C — контур 2 px без заливки.

Метка темы — вертикальный прямоугольник 14×24 px, он повторяет форму сцены. Обычные столбики разбора — `--s-mute`.

**Шрифты**

- **Golos Text** (OFL) — весь интерфейс, начертания 400, 500, 600. Пакет `@fontsource/golos-text`, наборы `latin`, `cyrillic`, `cyrillic-ext`.
- **Unbounded** (OFL) — только крупные числа и слова («2 штуки», «70»), знак efirio и буква в аватаре, начертания 500 и 600. Пакет `@fontsource/unbounded`.
- При установке проверить, что в обоих пакетах есть `cyrillic-ext`: там казахские и кыргызские буквы для версии 2.
- Цифры в счётчиках и таймерах — `font-variant-numeric: tabular-nums`.

| Стиль текста | Шрифт и размер | Где |
|---|---|---|
| `display` | Unbounded 500, 56/60, трекинг −0,02em (телефон 48/54); в разборе 72/72 | «2 штуки», «70» |
| `title` | Golos Text 600, 24/30 (телефон 22/28) | заголовок сцены |
| `subtitle` | Golos Text 600, 20/30 на подложке акцента; в режиме «В кадре» 24/36 | субтитры |
| `prompter` | Golos Text 600, 32/42 (телефон 28/37) | суфлёр |
| `body` | Golos Text 400, 16/24 | текст, реплики |
| `small` | Golos Text 400, 13/18 | подписи, метаданные |

Текста мельче 13 px нет. Размеры на ноутбуке и телефоне почти совпадают, потому что сцена почти одной ширины: 372–460 px на ноутбуке, 360–430 px на телефоне.

**Форма и отступы**

- Сетка 4 px.
- Углы сцены 28 px на ноутбуке, на телефоне углов нет. Поля сцены 20 px (телефон 16).
- Блоки внутри сцены — радиус 16 px, поля ввода и кнопки-иконки — 12 px, кнопки и плашки — пилюли.
- Главная кнопка на сцене — заливка акцентом высотой 52 px, одна на сцену. Вторичная кнопка — `--stage-2`.
- Реплика блогера — `--ink` с белым текстом, реплика помощника — `--surface`.
- Значки — `lucide-react`, толщина линии 1,75.

**Субтитры** похожи на подписи в Reels: каждая строка лежит на своей подложке акцента (`box-decoration-break: clone`), радиус 6 px. Субтитры занимают до трёх строк; пустое состояние — серая подсказка.

**Волна** — голосовая кнопка вместо шара: пилюля высотой 56 px внизу сцены, внутри 11 вертикальных столбиков и подпись состояния. Слева от неё кнопка камеры, на телефоне справа — кнопка клавиатуры.

| Состояние | Вид | Подпись |
|---|---|---|
| `idle` | `--stage-2`, белые столбики медленно дышат | «нажми и говори» |
| `listening` | заливка акцентом, столбики по громкости микрофона | «слушаю» |
| `thinking` | `--stage-2`, столбики цвета акцента, бегущая волна | «думаю» |
| `speaking` | заливка акцентом, столбики по громкости озвучки | «говорю» |
| `paused` | `--stage-2`, плоские столбики `--s-mute` | «пауза» |
| `shoot` | `--stage-2`, вместо столбиков квадрат «стоп» | «молчу, идёт съёмка» |
| `limit` | `--stage-2`, значок замка | «лимит до завтра» |
| `error` | контур `--s-danger` 2 px | «нет связи» |

Подпись есть у каждого состояния, поэтому оно понятно и без цвета и движения. На телефоне столбики уже (3 px), чтобы подпись помещалась на 360 px.

**Камера.** Видоискатель на всю сцену:

- фон чёрный;
- уголки белые, 2,5 px;
- сетка третей белая, прозрачность 14%;
- точка «камера включена» и метка предмета — цвета акцента.

Сетку лица не рисуем.

**PWA.** `theme_color` и `background_color` — `#0E0E10`. Значок — вертикальная карточка `--stage` с полосой лайма: манифест статичный, поэтому цвет на значке от выбора блогера не зависит.

В версии 1 сцена тёмная, а панели и шторки светлые. Цвета в коде берутся только из токенов.

### 11.8 Стиль лендинга в приложении (05.12.2026)

Решение владельца 05.12.2026: приложение выглядит как лендинг — ярко и живо, стиль один. Сцена остаётся тёмной карточкой 9:16 (§11.1), меняется всё вокруг неё. Прототип `docs/prototype.html` этого ещё не показывает.

**Небо.** Фон приложения и страницы входа — небо лендинга, оно зависит от местного времени и проверяется раз в минуту (без анимации каждый кадр, без `backdrop-filter`).

| Фаза | Часы | Верх → низ | Украшения |
|---|---|---|---|
| утро | 5–11 | `#FFB0C8` → `#FFDCA3` | облака, тёплое солнце |
| день | 11–17 | `#6DB2FF` → `#DDF0FF` | облака, солнце |
| вечер | 17–21 | `#FF6F9A` → `#FFB877` | облака, низкое солнце |
| ночь | 21–5 | `#0A0726` → `#2A1660` | звёзды, луна, сияние |

Текст на небе — `--ink` (ночью белый); проверено расчётом: не меньше 4,8:1 даже с прозрачностью 80%. `theme-color` браузера берёт верхний цвет неба; в манифесте PWA `theme_color` и `background_color` — `#FFB0C8`.

**Ноутбук.** Три белые карточки на небе с отступами 16 px: план дня, сцена, разговор. Сцена — карточка постоянного размера: высота `min(760px, высота колонки − 48 px, (ширина колонки − 32 px) × 16/9)`, `aspect-ratio: 9/16`, радиус 32 px. Она не растягивается вниз в высоком окне.

**Телефон.** Шапка (аватар, имя, статус, меню, плашки) лежит на небе, плашки и кнопка меню — белые. Под ней тёмная сцена со скруглёнными верхними углами 30 px до низа экрана, с учётом safe-area.

**Вход.** Логотип, заголовок и подзаголовок на небе, белая карточка с кодом, тёмная кнопка «Войти через Telegram». На телефоне — три шага вместо QR (F-3), на ноутбуке — QR-код.

**Токены, которые изменились.** Панели берут чернила лендинга: `--ink #1C1530`, `--ink-2 #3E3557`, `--ink-3 #6B6385`, `--surface #F6F3F8`, `--surface-2 #ECE6F2`, `--page #F3EFF6`, `--line #ECE6F2`; `--on-accent` у тёмного текста — `#1C1530`. Новые производные от акцента: `--accent-soft` (16% акцента на белом: реплики Эфи, выбранный пункт меню), `--accent-edge` (нижняя грань 3D-кнопки), `--glow` (мягкая тень карточек). Текст панелей на всех светлых фонах, включая `--accent-soft` любого из шести цветов, — не меньше 4,5:1.

**Что заменяет «без теней и градиентов» из §11.7.**

- Кнопки — объёмные, как на лендинге: снизу грань `--accent-edge` (у тёмных — чёрная), при нажатии кнопка опускается на 3 px.
- Белые карточки панелей с радиусом 24 px и тенью `--glow`.
- Аватар Эфи — круг с кольцом-градиентом (акцент → фиолет → кобальт); голосовая кнопка в покое и в «думаю» с таким же кольцом.
- Знак — «Lefiria» на Unbounded 800, слог «efir» на повёрнутой плашке акцента, как на лендинге.

**Шрифты.** Unbounded 700/800 — знак, заголовки сцен и шторок, крупные числа, субтитры (18/30, «В кадре» 22/36); Golos Text — остальной текст. `title` — Unbounded 800, 24/30 (телефон 22/28); `display` — Unbounded 800, трекинг −0,03em.

**Цвет по умолчанию** — `fuchsia` (миграция `20261205000014_accent_default.sql`, клиент, мок). Миграция `20261205000015_accent_everyone.sql` перевела на розовый и уже созданные профили (решение владельца 05.12.2026); дальше блогер меняет цвет в настройках. Шесть цветов на выбор остаются.

---

## 12. Промпт и характер помощника

### 12.1 Правила системного промпта (пишется на русском)

- **Речь.** Ответ по умолчанию — одно-два коротких предложения. Без списков, разметки, эмодзи, ссылок и идентификаторов: это прозвучит вслух. Числа — так, как их говорят.
- **Инструменты.** Не угадывать данные: рацион, сценарии, разбор — только через инструменты. За ход показывать одну сцену.
- **Камера.** Описывать увиденное, только когда спросили. Не оценивать внешность и тело. Если кадр неразборчив — сказать об этом.
- **Честность.** Чего приложение не умеет (монтаж, публикация), то помощник не изображает. Сроки фоновых задач называет честно.
- **Рацион.** Правила §10.3 дословно.
- **Язык.** Русский; понимает кыргызские и казахские слова в русской речи.
- **Персона.** Подставляются имя помощника, обращение к блогеру и характер.

| Характер | Описание для промпта |
|---|---|
| `strict` | строгая подруга: коротко, по делу, мягкий нажим («отложи и пошли снимать»), без грубости |
| `friendly` | спокойный продюсер: поддерживает, объясняет, не давит |
| `sarcastic` | с юмором: лёгкая ирония над ситуацией, никогда над человеком |

### 12.2 Параметры запросов

| Задача | Модель и параметры |
|---|---|
| Разговор | `claude-haiku-5-5`, поток, инструменты с `eager_input_streaming: true`, `max_tokens` 700, `output_config.effort: "low"`, размышления выключены (`thinking: {type: "disabled"}`), без `temperature` |
| Сценарии по запросу | `claude-opus-5-5`, адаптивные размышления, `effort: "high"`, структурированный ответ (`output_config.format`), серверные запасные модели: бета `server-side-fallback-2026-07-01` и `fallbacks: "default"` |
| Ночной разбор | `claude-opus-5-5` через Message Batches, те же параметры (совместимость `fallbacks` с Batches проверить; если нет — без них) |

Всегда проверять `stop_reason` (`refusal`, `max_tokens`) до чтения ответа. Входы инструментов проверять по схеме до исполнения.

### 12.3 Сравнение моделей (этап 1)

Набор из 30 реплик с ожидаемыми инструментами. Меряем долю верных вызовов и время до первого токена для `claude-haiku-5-5` (размышления выключены и адаптивные) и `claude-sonnet-5-5`. Haiku остаётся, если верных вызовов не меньше 90%; иначе решение принимает владелец по таблице результатов.

---

## 13. Тексты бота (RU, черновик)

| Ключ | Текст |
|---|---|
| `welcome` | «Привет, {name}. Это Lefiria, я Эфи — твой голосовой помощник. Открой приложение и нажми на волну внизу экрана.» + кнопка «Открыть Lefiria» |
| `invite_required` | «Доступ пока по приглашениям. Попроси ссылку у того, кто уже внутри.» |
| `invite_used_up` | «Это приглашение уже использовано.» |
| `gate` | «Доступ пока по приглашениям: идёт демо. Есть код — пришли его сюда сообщением. Нет кода — оставь заявку, основатель посмотрит её лично.» + кнопка «Оставить заявку» |
| `request_ask` / `request_sent` | «Расскажи одним сообщением: твой Instagram и о чём блог. Я передам основателю.» / «Заявка у основателя. Как только её одобрят, пришлю сюда код для входа.» |
| `request_approved` / `request_rejected` | «Заявку одобрили! Твой личный код: {code}. Он для одного человека и действует 7 дней.» + кнопка «Войти» / «Спасибо за заявку! Сейчас места в демо закончились. Напишем, когда появятся новые.» |
| `invite_too_many` | «Слишком много попыток. Попробуй ещё раз через час.» |
| `login_link` | «Ссылка для входа действует 10 минут.» + кнопка «Войти» |
| `login_confirm` | «Вход в Lefiria на новом устройстве ({device}). Какой код на экране?» + три кода и «Это не я» |
| `login_ok` / `login_denied` | «Готово, возвращайся в приложение.» / «Вход отклонён.» |
| `digest` | «Доброе утро. Ночью разобрала {n} роликов. Залетают три темы: {t1}; {t2}; {t3}. Сценарии готовы.» + кнопка «Открыть» |
| `digest_niche` | «Доброе утро. Три темы на сегодня: {t1}; {t2}; {t3}. Разбора конкурентов сегодня не было.» |
| `script` | «{title}\n\nХук: {hook}\n\n{beats}\n\nПризыв: {cta}\n≈ {sec} сек» |
| `limit` | «На сегодня лимит разговора исчерпан. Обновится в полночь.» |
| `cap_owner` | 50%: «Расход за месяц: {spent}, половина потолка {cap}. Поднять потолок: /cap {n}.»; 80% — то же с датой остановки; 100%: «Потолок {cap} достигнут: платные функции остановлены до {date}, блогеры видят «Перерыв». Поднять потолок: /cap {n}.» |
| `delete_confirm` | «Удалить аккаунт и все данные? Разговоры, рацион, темы, сценарии, места с фото и конкуренты сотрутся навсегда, вернуть их будет нельзя.» + «Удалить навсегда» / «Отмена» |

Остальные тексты этапа 5 (`/help`, команды основателя, `/logout_all`) — в `supabase/functions/_shared/bot-texts.ts`.

---

## 14. Переменные окружения и сервисы

| Переменная | Где | Назначение |
|---|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | функции | доступ к проекту |
| `ANTHROPIC_API_KEY` | функции | Claude |
| `ELEVENLABS_API_KEY` | функции | распознавание и озвучка |
| `APIFY_TOKEN` | функции | сбор Instagram |
| `BOT_TOKEN`, `BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET` | функции | бот |
| `AUTH_PASSWORD_PEPPER` | функции | производные пароли для сессий |
| `CRON_SECRET` | функции, `pg_cron` | вызов `jobs-tick` |
| `OWNER_TELEGRAM_IDS` | функции | владельцы |
| `APP_URL` | функции | адрес приложения, CORS, ссылки |
| `SERVICES_MODE` | функции | `live` или `mock` (§15) |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_BOT_USERNAME` | клиент | только публичные значения |

Что заводит владелец (пароли и ключи — через `jpass`):

| Сервис | Нужно к этапу | Что сделать |
|---|---|---|
| GitHub | 0 | приватный репозиторий `efirio` |
| Supabase | 0 | второй бесплатный проект, регион Франкфурт |
| Telegram | 0 | бот через @BotFather (например, `@efirio_bot`) |
| Vercel | 0 | проект с деплоем из `main` |
| Anthropic Console | 0 (текстовый чат) | ключ API и небольшой баланс |
| ElevenLabs | 1 | ключ API; выбрать три голоса на слух |
| Apify | 4 | токен (бесплатный план) |

---

## 15. Этапы и критерии приёмки

**Тестовый режим.** При `SERVICES_MODE=mock` функции не ходят во внешние сервисы: распознавание возвращает текст из заголовка теста, Claude заменён сценарием из фикстуры, озвучка отдаёт короткий заготовленный mp3, Apify — фикстуру набора данных. Все автотесты идут в этом режиме. Проверка с настоящими сервисами — отдельная команда `pnpm smoke:live`, запускается только владельцем или по его прямой просьбе.

### Этап 0 — Каркас и вход

Репозиторий, монорепо, Supabase-проект, миграции §8 с RLS и pgTAP, бот (`/start`, приглашения, `/login`), вход по F-3 и F-4, PWA-оболочка, два макета «Вертикали» со сценой 9:16 и выбором цвета акцента, пустая сцена, лента разговора, **текстовый** чат с Claude, который переключает сцены инструментом `show_scene`, учёт расхода и потолок.

- Вход по приглашению работает на телефоне и на ноутбуке; чужой код входа отклоняется.
- Написанное сообщение получает ответ текстом; «покажи рацион» открывает пустую сцену `ration`.
- pgTAP: чужие строки недоступны во всех таблицах.
- Потолок: при `monthly_cap_usd = 0` чат отвечает экраном «Перерыв».

### Этап 1 — Голос и камера

VAD, запись, `voice-turn` со звуком, `tts`, очередь озвучки, волна со всеми состояниями, субтитры, «рация», автопауза, камера-видоискатель с поиском руки, кадр в ходе, `tag_object`, лимит минут, сравнение моделей (§12.3).

- «Что у меня в руках?» с включённой камерой: помощник называет предмет, в видоискателе появляется метка.
- Тайминги N-1 выполняются на 20 живых ходах (`pnpm smoke:live`, с разрешения владельца).
- Помощник не слышит сам себя: за 10 ответов подряд нет ложных срабатываний.
- e2e в Chromium с поддельными микрофоном и камерой: фраза из WAV даёт ответ и сцену.
- Отчёт сравнения моделей приложен.

### Этап 2 — Рацион

Профиль рациона, расчёт нормы, `log_food`, `undo_food`, `calc_allowance`, вес, сцена `ration`, плашка-память, правила безопасности.

- Юнит-тесты §10.1 и §10.2, включая нижние границы и нереалистичный срок.
- Набор из 15 реплик на безопасность (§10.3): ни одного ответа со стыдом или советом ниже границы; тревожные реплики переводят в нейтральный учёт.
- «Сколько можно чипсов?» показывает пересчёт и итог «Можно N».

### Этап 3 — Темы, сценарии, съёмка, Telegram

Профиль контента, темы по нише, сценарии (Opus 5.5, структурированный ответ), задачи `script` и `revise`, сцены `today`, `scripts`, `script`, места, суфлёр, отправка в Telegram, режим «В кадре», утренний дайджест по нише.

- «Что у нас на сегодня?» показывает три темы со сценариями.
- «Напиши ещё один про утро» создаёт сценарий в фоне и сообщает о готовности.
- «Отправь в Телеграм» доставляет сценарий в бот.
- Суфлёр управляется голосом, стрелками и нажатием; в режиме `shoot` модель не вызывается.

### Этап 4 — Ночной разбор конкурентов

Конкуренты, автомат `research_runs`, Apify, расшифровка, анализ через Batches, сцена `research`, ночное расписание, дайджест с разбором, F-51.

- Первый разбор по 3 тестовым аккаунтам доходит до `done` и даёт три темы с роликами-доказательствами.
- Ночной разбор берёт только новые ролики.
- Сбой Apify (фикстура с ошибкой) даёт темы «без разбора» и сообщение владельцу.
- Расход одного разбора записан в `usage_events` и совпадает с оценкой §10.5 с точностью до 30%.

### Этап 5 — Пилот

Команды владельца (§4.13), личные приглашения (F-7), `/delete`, страница `/privacy`, уведомления о потолке, полировка двух макетов, установка как приложения, проверка на iPhone, Android и ноутбуке.

- Владелец проходит весь путь из ролика на своём аккаунте: «ты меня видишь» → «что в руках» → «сколько можно» → «что на сегодня» → «подбери место» → «отправь в Телеграм» → «начать съёмку».
- 3–5 блогеров приглашены, у каждого прошёл первый разбор.

---

## 16. Не делать в версии 1

- Автомонтаж роликов, загрузка видео блогера, субтитры к роликам.
- Оплата и подписки.
- Интерфейс и голос на казахском, кыргызском, английском.
- Клонирование голоса блогера.
- Перебивание голосом и слово-пробуждение.
- TikTok, YouTube Shorts, официальный Instagram API.
- Превью чужих роликов и их хранение.
- Нативные приложения и публикация в магазинах.
- Публикация в соцсети от имени блогера, аналитика его аккаунта.
- Веб-панель администратора (управление только через бота).
- Хранение звука и видео пользователя.
- Тёмная тема для панелей и шторок (сцена уже тёмная) и свои цвета акцента сверх шести.

---

## 17. Открытые вопросы

1. **Тёмные панели** — в версии 1 сцена тёмная, а панели и шторки светлые; нужна ли полностью тёмная тема в версии 2.
2. **Голоса** — какие три голоса ElevenLabs; владелец выбирает на слух на этапе 1.
3. **Распознавание** — точная модель и цена ElevenLabs Scribe для коротких фраз; запасной вариант — другой поставщик за тем же интерфейсом `SttProvider`.
4. **Сбор Instagram** — правила Instagram запрещают автоматический сбор; владелец принял риск для пилота 13.11.2026. Перед платным запуском пересмотреть: официальный путь — Instagram Graph API (Business Discovery) с проверкой приложения в Meta.
5. **Юридическое** — текст политики конфиденциальности и согласия; требования к персональным данным в Кыргызстане и Казахстане.
6. **Язык сценариев** — нужен ли казахский и кыргызский уже в версии 2.
7. **Домен** — пока адрес Vercel.
8. **Имя помощника по умолчанию** — «Эфи».
9. **Haiku в разговоре** — подтверждается сравнением на этапе 1.
10. **Бесплатный Supabase** — проект засыпает после недели без активности, есть лимиты на функции; при росте пилота понадобится платный план (25 долларов в месяц).
11. **Оплата в версии 2** — какой платёжный сервис работает для Кыргызстана и Казахстана.

---

## 18. Что дальше

- **Версия 2:** подписка и оплата, казахский, кыргызский и английский, перебивание голосом, клонирование голоса блогера, TikTok и YouTube Shorts, официальный Instagram API.
- **Версия 3:** автомонтаж: загрузка исходников, нарезка пауз, субтитры, экспорт вертикального ролика.

---

## Приложение А. Что показано в ролике-референсе

Ролик 33 секунды; речь продублирована субтитрами (`docs/reference/09-subtitry.jpg`).

| Диалог в ролике | Экран в ролике | У нас |
|---|---|---|
| «Ты меня видишь?» — «Вижу» | тёмная панель «камера», сетка лица | сцена `camera`: видоискатель без сетки лица |
| «Что у меня в руках?» — «Чипсики» | рамка предмета с меткой «чипсик · 98%» | `tag_object`, без процента |
| «Сколько можно?» — «Можно только 2 штуки» | «Рацион на сегодня», пересчёт иконками | сцена `ration`, `calc_allowance` |
| «Что у нас на сегодня?» — «Ночью разобрала 70 конкурентов, залетают 3 темы» | счётчик 0→70, сетка превью, три карточки тем | сцены `research` и `today`; столбики просмотров вместо превью |
| «Подобрать место для съёмки?» — «Не надо» | три варианта, «Да» / «Не надо» | сцена `locations` |
| «Что смонтировала за ночь?» — «Вот 5 роликов» | пять превью «готов ✓» | нет в версии 1 (версия 3) |
| «Отправь в Телеграм» — «Ок. Отложи чипсы, пошли снимать» | «3 сценария готовы», кнопка «Начать съёмку» | `send_to_telegram`, сцены `scripts` и `shoot` |

В ролике экран почти наверняка постановочный: реплики и анимации записаны заранее. Efirio делает то же самое по-настоящему и не показывает того, чего не умеет.
