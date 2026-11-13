/** "1 декабря" from an ISO date (YYYY-MM-DD). */
export function formatDayMonth(iso: string, locale = "ru-RU"): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", timeZone: "UTC" }).format(d);
}

/** "пятница, 13 ноября" in the user's timezone. */
export function formatToday(now: Date, timezone: string, locale = "ru-RU"): string {
  try {
    return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: timezone }).format(now);
  } catch {
    return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" }).format(now);
  }
}
