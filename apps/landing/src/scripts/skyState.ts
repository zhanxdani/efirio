/** Что небо знает о текущем кадре. Заполняет `landing.ts` (он считает время суток по прокрутке), читает 3D-сцена `sky3d.ts`.
 *  Отдельный файл, чтобы основной скрипт не тянул за собой Three.js: сцена подгружается позже и по желанию. */
export type RGB = [number, number, number];

export interface SkyState {
  /** Цвета неба сверху и снизу, 0–255. */
  top: RGB;
  bot: RGB;
  /** 0 — день, 1 — ночь. */
  night: number;
  /** Час суток, 0–24. */
  hour: number;
  /** Центры солнца и луны на экране, px. */
  sun: [number, number];
  moon: [number, number];
  /** Цвет солнца, 0–255. */
  sunC: RGB;
  /** Растёт при каждом пересчёте раскладки: сцена перемеряет свои якоря. */
  rev: number;
}

export const SKY: SkyState = {
  top: [255, 176, 200], bot: [255, 220, 163], night: 0, hour: 7,
  sun: [0, 0], moon: [0, 0], sunC: [255, 212, 92], rev: 0,
};
