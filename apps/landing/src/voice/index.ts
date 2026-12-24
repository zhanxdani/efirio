/** Записанные фразы Эфи: имя → адрес файла. Голос пока только русский (`src/voice/ru/*.mp3`, их пишет scripts/record-voice.mjs).
 *  Фраза без файла или с изменённым текстом идёт только текстом: старый звук под новыми словами не прозвучит. */
import type { Lang } from '../i18n/types';

export const voices = (files: Record<string, string>, recorded: Record<string, string> | undefined, lines: Record<string, string>, lang: Lang): Record<string, string> =>
  lang !== 'ru' ? {} : Object.fromEntries(Object.entries(files)
    .map(([p, url]): [string, string] => [p.replace(/^.*\/|\.mp3$/g, ''), url])
    .filter(([id]) => id in lines && recorded?.[id] === lines[id]));
