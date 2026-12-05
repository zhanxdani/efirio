# Приложение в стиле лендинга — план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** веб-приложение `apps/web` в одном стиле с лендингом: небо по времени суток, тёмная сцена постоянного размера на ноутбуке, шапка на небе на телефоне, вход на телефоне без QR.

**Architecture:** стиль задают токены и общие классы в `index.css` и несколько общих компонентов (`Sky`, `Logo`, `Avatar`, `Button`, `VoiceWave`, `Sheet`); оболочки `AppShell` и `AuthPage` раскладывают их по-разному для ноутбука и телефона. Сцены почти не меняются — они наследуют шрифты и кнопки.

**Tech Stack:** React 18, TypeScript strict, Tailwind 4, Vitest + Testing Library, Playwright, Supabase migrations + pgTAP.

**Spec:** `docs/superpowers/specs/2026-12-05-app-landing-style-design.md`

## Global Constraints

- Все строки UI — через i18n-ключи в `apps/web/src/i18n/ru.json`; TypeScript strict, без `any`.
- Цвета в коде — только из токенов `index.css` (исключение — SVG-рисунок неба и QR).
- Небо: не чаще раза в минуту, без анимации, без `backdrop-filter`, без смены переменных на `:root` по таймеру.
- Схема БД — только новой миграцией в `supabase/migrations/`.
- Автотесты в `SERVICES_MODE=mock`: `pnpm test:all` и `pnpm e2e` зелёные.
- Ноутбук — от 1024 px (`DESKTOP_QUERY`), сцена `min(720px, 100cqh − 48px, (100cqw − 32px)·16/9)`.

## Review Focus

- Низкое окно ноутбука (1024×640): сцена уменьшается и целиком видна, панели прокручиваются.
- Ночь: текст шапки на телефоне белый и читается на тёмном небе.
- Установленное приложение на iPhone: шапка ниже часов (`safe-area-inset-top`), кнопки выше полосы «домой».
- Вход в браузере Telegram на телефоне: подсказка «Открой в Safari или Chrome» видна над кнопкой.
- Смена части суток при открытом приложении: небо меняется без перезагрузки.

---

### Task 1: Небо и токены

**Files:** Create `apps/web/src/shared/ui/Sky.tsx`, `apps/web/src/shared/lib/sky.ts`, `apps/web/src/shared/lib/sky.test.ts`; Modify `apps/web/src/index.css`.

**Interfaces:** Produces `type SkyPhase = "morning" | "day" | "evening" | "night"`, `skyPhase(hour: number): SkyPhase`, `SKY: Record<SkyPhase, { top: string; bottom: string }>`, `useSkyPhase(): SkyPhase`, `<Sky />` (fixed, на весь экран, `data-sky` с частью суток).

- [ ] Тест `skyPhase`: 4→night, 5→morning, 10→morning, 11→day, 16→day, 17→evening, 20→evening, 21→night, 23→night.
- [ ] `skyPhase`, `SKY` (утро `#FFB0C8→#FFDCA3`, день `#6DB2FF→#DDF0FF`, вечер `#FF6F9A→#FFB877`, ночь `#0A0726→#2A1660`), `useSkyPhase` (интервал 60 с, пишет `meta[name=theme-color]` = `top`).
- [ ] `Sky`: градиент, статичные солнце/луна/облака/звёзды по части суток, `aria-hidden`.
- [ ] Токены светлого слоя из лендинга, `--accent-soft`, Unbounded 700/800, `t-title`/`t-display`/`subtitle` на Unbounded, `.b3d`, `.stage-card` с новой формулой.

### Task 2: Общие компоненты

**Files:** Create `apps/web/src/shared/ui/Logo.tsx`; Modify `Avatar.tsx`, `Button.tsx` (+ вариант `ink`), `Sheet.tsx`, `features/stage/VoiceWave.tsx`.

**Interfaces:** `Logo({ className?: string })` — текст `t("app.name")`, подстрока `efir` на плашке акцента, `aria-label` = имя. `Button` variant `"ink"`.

- [ ] Тест `Logo`: имя «Lefiria» доступно как текст ссылки/метки, плашка содержит «efir».
- [ ] Реализация; существующие тесты `VoiceWave` и `AccentPicker` зелёные.

### Task 3: Ноутбук

**Files:** Modify `app/AppShell.tsx`, `features/stage/PlanPanel.tsx`, `features/stage/NavList.tsx`, `features/conversation/ConversationPanel.tsx`, `features/stage/Stage.tsx`.

- [ ] Небо на весь экран; «План дня» и «Разговор» — белые карточки с отступом 16 px; сцена по центру постоянного размера.
- [ ] Проверка снимками 1440×900, 1440×1200, 1024×640.

### Task 4: Телефон

**Files:** Modify `app/AppShell.tsx`, `features/stage/Stage.tsx`, `features/stage/StageHeader.tsx`, `features/ration/MemoryChip.tsx`, `features/stage/MenuSheet.tsx`.

**Interfaces:** `Stage` получает `variant: "card" | "full"`; при `"full"` шапка рисуется над сценой на небе (`StageHeader` с `onSky`).

- [ ] Шапка и плашки на небе (на ночном небе — белые), сцена `rounded-t-[30px]`, отступ сверху `safe-area-inset-top`.
- [ ] Проверка снимками iPhone 13, iPhone SE, ночь.

### Task 5: Вход

**Files:** Modify `features/auth/AuthPage.tsx`, `i18n/ru.json`; Create `features/auth/auth.test.tsx`; Modify `app/useMediaQuery.ts` (+ `LAPTOP_LOGIN_QUERY = "(min-width: 1024px) and (pointer: fine)"`).

- [ ] Тест: на телефоне (matchMedia false) нет QR (`role=img`, «QR»), есть три шага и кнопка «Войти через Telegram»; на ноутбуке QR есть.
- [ ] Реализация на небе, белая карточка, логотип.

### Task 6: Розовый по умолчанию

**Files:** Create `supabase/migrations/20261205000014_accent_default.sql`, Modify `supabase/tests/profiles.test.sql`, `apps/web/index.html`, `apps/web/src/shared/lib/accent.ts`, `SettingsScene.tsx`, `scripts/dev-mock-api.mjs`.

- [ ] pgTAP: `col_default_is('profiles','accent','''fuchsia''::text')`.
- [ ] Миграция `alter table profiles alter column accent set default 'fuchsia'`; клиент по умолчанию `fuchsia`.

### Task 7: Сцены, ТЗ, проверка

- [ ] Плашка «сценарий · готов» в `today`; `BreakScene` и счётчики на Unbounded.
- [ ] SPEC §11.2, §11.3, §11.7, F-3 и `CLAUDE.md` — решение владельца 05.12.2026.
- [ ] `pnpm test:all`, `pnpm e2e`, снимки ноутбука и телефона, коммит, пуш в ветку.
