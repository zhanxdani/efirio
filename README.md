# Efirio

Голосовой ИИ-помощник для блогеров: PWA для ноутбука и телефона плюс Telegram-бот. Требования — `docs/SPEC.md`, стиль — `docs/prototype.html`, отчёты по этапам — `docs/stages/`.

## Структура

- `apps/web` — клиент (Vite 6, React 18, TS strict, Tailwind 4, zustand, TanStack Query, i18n).
- `supabase/migrations` — схема и RLS; `supabase/tests` — pgTAP; `supabase/functions` — Edge Functions (Deno).
- `scripts/local-db` — Postgres + pgTAP без Docker; `scripts/dev-mock-api.mjs` — подмена Supabase и функций для просмотра клиента.

## Команды

```
pnpm i
pnpm test:all     # tsc + Vitest + pgTAP + deno test (SERVICES_MODE=mock, без денег)
pnpm dev          # клиент; ключи — в apps/web/.env.local по образцу .env.example
pnpm build
pnpm e2e          # Playwright, Chromium с поддельными микрофоном и камерой, мок-API (один раз: npx playwright install chromium)
```

Запуск с настоящими сервисами (`pnpm smoke:live`, `pnpm eval:models`) — только по прямой просьбе владельца: они платные.
