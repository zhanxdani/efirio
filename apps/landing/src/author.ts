/**
 * Люди проекта: подпись автора внизу лендинга и окно «О нас». Роли и пару строк о себе — в i18n (`about.people`).
 * Пустая ссылка — кнопка не показывается.
 * Фото: положи файл в apps/landing/public/team/ (например aliza.jpg, лучше квадрат или 4:5, от 400 px)
 * и впиши photo: '/team/aliza.jpg'. Пока пусто, вместо фото — первая буква имени на цветном фоне.
 */
export type PersonId = 'aliza' | 'jantai';
export interface Person { id: PersonId; name: string; photo: string; instagram: string; github: string }

export const TEAM: Person[] = [
  { id: 'aliza', name: 'Ализа', photo: '', instagram: 'https://www.instagram.com/alizailss/', github: '' },
  { id: 'jantai', name: 'Джантай', photo: '', instagram: '', github: 'https://github.com/zhanxdani' },
];

/** Автор проекта: подпись в подвале. */
export const AUTHOR = TEAM[0];

/** Кнопка «Telegram: поддержка» в подвале. */
export const SUPPORT = 'https://t.me/mlrdzd';
