# Ограничение частоты входа: чей адрес считается (24.12.2026)

## Что было не так
Функции входа пускают 10 запросов в минуту с одного адреса (SPEC §9.2). Адрес брался из первого звена заголовка `x-forwarded-for`. Первое звено пишет сам вызывающий: Cloudflare, через который идёт Supabase, не заменяет присланный заголовок, а дописывает настоящий адрес в конец. Поэтому:
- ограничение обходилось сменой первого звена (30 запросов с 30 разными звеньями проходили все);
- можно было потратить чужой лимит, прислав чужой адрес первым звеном, и человек получал 429 на входе.

Подделать вход это не позволяло: токены и подпись Telegram не угадать.

## Какой заголовок верный и откуда это известно
- Supabase, «Query plans with explain()»: «The filter reads the client IP from the `cf-connecting-ip` header, which the Supabase Platform sets on every request» — https://supabase.com/docs/guides/api/query-plans#production-use-with-pre-request-protection
- Cloudflare, «Cloudflare HTTP headers»: если `X-Forwarded-For` уже был в запросе, Cloudflare дописывает адрес в конец; для адреса посетителя советует `CF-Connecting-IP`, а не `X-Forwarded-For` — https://developers.cloudflare.com/fundamentals/reference/http-headers/
- Supabase, «Log sources and fields»: шлюз записывает `cf-connecting-ip` и `x-real-ip` — https://supabase.com/docs/guides/observability/log-field-reference#captured-http-headers

Чего в документации нет: отдельной фразы, что до Edge Function `cf-connecting-ip` доходит без изменений. Пример Supabase для Edge Functions (Turnstile) до сих пор берёт первое звено `x-forwarded-for`; исправление примера на `cf-connecting-ip` предложено, но не принято (supabase/supabase#54937). Поэтому после выкладки нужна одна проверка вживую (ниже).

## Что сделано
Одно место решает, чей адрес: `clientIp()` в `supabase/functions/_shared/auth.ts`.
1. `cf-connecting-ip`, если это адрес и не адрес самой платформы.
2. Иначе (локальный запуск, свой сервер) — звено `x-forwarded-for`, которое дописал ближайший прокси: справа налево, пропуская внутренние адреса. Первое звено не используется никогда.
3. Иначе `unknown`: все такие запросы делят один лимит.

Адресами платформы считаются частные, локальные и link-local диапазоны и `2a06:98c0:3600::103` — адрес, который Cloudflare ставит в `cf-connecting-ip`, когда запрос делает Worker из другой зоны. Без этой защиты все люди могли бы оказаться в одном лимите.

Схема БД и лимит (10 в минуту) не менялись.

## Тесты
`supabase/functions/_shared/rate.test.ts`, 9 тестов: смена первого звена — тот же клиент; чужой адрес первым звеном не тратит чужой лимит; разные настоящие адреса считаются отдельно; `auth-start` — из 30 запросов с 30 разными первыми звеньями проходят 10; разбор заголовков по случаям.

Deno в тестовом режиме: 382 из 382 (было 373). Поверх ветки с Mini App (`claude/intelligent-franklin-i5s02i`, там `auth-telegram`): 393 из 393, её тесты не менялись.

## Что выложить
`auth-start`, `auth-poll`, `auth-exchange`; `auth-telegram` — когда ветка с Mini App будет слита (функция есть только там, помощник у неё тот же). Другие функции `clientIp()` не используют.

## Проверка после выкладки
Дважды вызвать `auth-start` с одного компьютера с разными выдуманными `X-Forwarded-For`, затем посмотреть ключи в `rate_limits`:

```sql
select key, hits from rate_limits where key like 'auth-start:%' and expires_at > now() order by window_start desc limit 5;
```

- Одна строка с настоящим адресом компьютера и `hits = 2` — всё верно.
- Две строки с выдуманными адресами — выложена старая версия.
- `auth-start:unknown` или один и тот же адрес у разных людей — до функции не доходит ни один надёжный заголовок: сообщить, ничего не менять наугад.

## Не сделано
- На живой платформе не проверено (выкладка — за владельцем).
- Адреса IPv6 считаются по одному. У кого есть целая подсеть IPv6, может менять адреса внутри неё; это отдельная задача (считать по /64).
