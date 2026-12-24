import type { PersonId } from '../author';
import type { DayPart } from '../scripts/guest';

export type Lang = 'ru' | 'ky' | 'kk';
export type Stage = 'done' | 'now' | 'next' | 'later';
/** Экраны, на которых стоит Эфи и говорит одну фразу (кроме первого: там приветствие). */
export type EfiScreen = 'morning' | 'cam' | 'shoot' | 'send' | 'night' | 'roadsec' | 'faq' | 'pilot';

/** Блюдо: кнопка, подпись на камере, слова Эфи, ккал, белки, жиры, углеводы (г). */
export type Food = [string, string, string, number, number, number, number];

/** Тексты, которые меняет скрипт на странице. */
export interface Dyn {
  /** Приветствие первого экрана: зависит от часов гостя. */
  HI: Record<DayPart, string>;
  /** Остальные фразы первого экрана, идут по кругу после приветствия. */
  PH: string[];
  NICHE: [string, string[]][];
  FOOD: Food[];
  TIPS: string[];
  SENT: [string, string][];
  PROMPT: string[];
  WHY: string[];
  WHYT: string;
  ST: Record<Stage, string>;
  ROAD: [string, string][];
  SCRIPT: string;
  ISLAND: string[];
}

export interface Dict {
  lang: Lang;
  title: string;
  description: string;
  nav: { cta: string; lang: string; time: string; island: string };
  hero: { tag: string; h1: string[]; lead: string; cue: string; vTop: string; vHint: string; vColor: string; nowAt: string; nowBtn: string };
  /** Фразы Эфи по экранам и подписи её кнопок. */
  efi: { listen: string; mute: string; unmute: string; say: Record<EfiScreen, string> };
  morning: { h2: string; lead: string; nicheLabel: string; now: string; push: string; hello: string; open: string };
  cam: { h2: string; lead: string; showLabel: string; me: string; left: string; note: string; macros: [string, string, string] };
  shoot: { h2: string; lead: string; take: string; scene: string };
  send: { h2: string; lead: string; sent: string; again: string };
  night: { h2: string; lead: string; awake: string; st1: string; st2: string; st3: string; hint: string };
  road: { h2: string; lead: string };
  /** Вопросы и ответы: [вопрос, ответ]. Про цену здесь не пишем (решение владельца). */
  faq: { h2: string; lead: string; items: [string, string][] };
  pilot: { h2: string; lead: string; steps: [string, string][]; btn: string; small: string };
  footer: string;
  author: { label: string; support: string; more: string };
  /** Ссылки внизу на /privacy/ и /terms/ (тексты страниц пока только на русском). */
  legal: { privacy: string; terms: string };
  /** Окно «О нас»: people — [роль, пара строк о себе] по каждому человеку из author.ts. */
  about: { h: string; lead: string; close: string; people: Record<PersonId, [string, string]> };
  dyn: Dyn;
}

export const LANGS: { lang: Lang; code: string; name: string; href: string }[] = [
  { lang: 'ru', code: 'RU', name: 'Русский', href: '/' },
  { lang: 'ky', code: 'KG', name: 'Кыргызча', href: '/ky/' },
  { lang: 'kk', code: 'KZ', name: 'Қазақша', href: '/kk/' },
];
