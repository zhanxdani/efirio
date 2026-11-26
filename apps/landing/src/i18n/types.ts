export type Lang = 'ru' | 'ky' | 'kk';
export type Stage = 'done' | 'now' | 'next' | 'later';

/** Блюдо: кнопка, подпись на камере, слова Эфи, ккал, белки, жиры, углеводы (г). */
export type Food = [string, string, string, number, number, number, number];

/** Тексты, которые меняет скрипт на странице. */
export interface Dyn {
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
}

export interface Dict {
  lang: Lang;
  title: string;
  description: string;
  nav: { cta: string; lang: string; time: string };
  hero: { tag: string; h1: string[]; lead: string; cue: string; vTop: string; vHint: string; vColor: string };
  morning: { h2: string; lead: string; nicheLabel: string; now: string; push: string; hello: string; open: string };
  cam: { h2: string; lead: string; showLabel: string; me: string; left: string; note: string; macros: [string, string, string] };
  shoot: { h2: string; lead: string; take: string; scene: string };
  send: { h2: string; lead: string; sent: string; again: string };
  night: { h2: string; lead: string; awake: string; st1: string; st2: string; st3: string; hint: string };
  road: { h2: string; lead: string };
  pilot: { h2: string; lead: string; steps: [string, string][]; btn: string; small: string };
  footer: string;
  dyn: Dyn;
}

export const LANGS: { lang: Lang; code: string; name: string; href: string }[] = [
  { lang: 'ru', code: 'RU', name: 'Русский', href: '/' },
  { lang: 'ky', code: 'KG', name: 'Кыргызча', href: '/ky/' },
  { lang: 'kk', code: 'KZ', name: 'Қазақша', href: '/kk/' },
];
