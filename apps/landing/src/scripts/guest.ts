/** Время гостя и ритм речи: чистые функции без страницы, проверяются в tests/guest.test.mjs. */
export type DayPart = 'morning' | 'day' | 'evening' | 'night';

/** Часть суток по часу гостя (0–24, дробный). */
export const dayPart = (h: number): DayPart => (h < 5 || h >= 23 ? 'night' : h < 11 ? 'morning' : h < 17 ? 'day' : 'evening');

/** Экран, с которого начать: id секции, ближайшей к часу гостя. */
export const screenFor = (h: number): string => {
  if (h >= 23 || h < 3.5) return 'night';
  if (h < 5) return 'roadsec';
  if (h < 10) return 'morning';
  if (h < 13.5) return 'cam';
  if (h < 17.5) return 'shoot';
  return 'send';
};

export const clockText = (d: Date): string => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Когда начинается каждое слово (в секундах), если вся фраза звучит `total` секунд: длинные слова дольше, после знаков пауза. */
export const wordStarts = (text: string, total: number): number[] => {
  const w = text.split(' ').map((x) => x.length + 1 + (/[.!?…]$/.test(x) ? 5 : /[,:]$/.test(x) ? 2 : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  let acc = 0;
  return w.map((v) => { const s = (acc / sum) * total; acc += v; return s; });
};
