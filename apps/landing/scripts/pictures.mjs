/** Картинка для ссылки (public/og/*.jpg, 1200×630, по одной на язык) и значок сайта (public/icon*.png, favicon.ico).
 *  Запуск из apps/landing после правки заголовков или Эфи: node scripts/pictures.mjs
 *  Рисует Chromium из Playwright (в проекте он уже есть для e2e приложения). Голова для значка — models/efi_icon.webp. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { chromium } = createRequire(`${root}../web/package.json`)('@playwright/test');
const data = async (p, type) => `data:${type};base64,${(await readFile(root + p)).toString('base64')}`;
const img = (n) => data(`public/models/${n}.webp`, 'image/webp');
const font = async (fam, w, sub) => `@font-face{font-family:${fam};font-weight:${w};src:url(${await data(`node_modules/@fontsource/${fam}/files/${fam}-${sub}-${w}-normal.woff2`, 'font/woff2')});unicode-range:${sub === 'latin' ? 'U+0000-00FF' : sub === 'cyrillic' ? 'U+0400-045F,U+0490-0491,U+04B0-04B1' : 'U+0460-048F,U+0492-04AF,U+04B2-052F'}}`;

const TEXT = {
  ru: ['День', 'с Эфи', 'Голосовой ассистент блогера:', 'темы, сценарии, съёмка, рацион'],
  ky: ['Эфи менен', 'бир күн', 'Блогердин үн жардамчысы:', 'темалар, сценарийлер, тартуу'],
  kk: ['Эфимен', 'бір күн', 'Блогердің дауыстық көмекшісі:', 'тақырыптар, сценарийлер, түсірілім'],
};

const fonts = (await Promise.all([
  font('unbounded', 800, 'latin'), font('unbounded', 800, 'cyrillic'),
  ...['latin', 'cyrillic', 'cyrillic-ext'].flatMap((s) => [font('montserrat', 800, s), font('golos-text', 500, s)]),
])).join('');
const [sun, efi, rose, blue, heart, star, head] = await Promise.all([img('sun_dawn'), img('efi_wave'), img('cloud_rose_a'), img('cloud_rose_b'), img('heart_b'), img('star_a'), data('models/efi_icon.webp', 'image/webp')]);

const card = (lang) => {
  const [a, b, c, d] = TEXT[lang], disp = lang === 'ru' ? 'unbounded' : 'montserrat', size = lang === 'ru' ? 124 : 112;
  return `<!doctype html><meta charset="utf-8"><style>${fonts}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;position:relative;overflow:hidden;background:linear-gradient(180deg,#FFB0C8,#FFDCA3);color:#1C1530;font:500 32px/1.35 golos-text}
img{position:absolute}.glow{position:absolute;left:470px;top:-90px;width:860px;height:860px;border-radius:50%;background:radial-gradient(circle,rgba(255,246,214,.95),rgba(255,226,150,.45) 42%,rgba(255,226,150,0) 68%)}
.logo{position:absolute;left:64px;top:52px;font:800 34px/1 unbounded;letter-spacing:-.02em}.logo b{display:inline-block;margin:0 .1em;padding:.12em .2em .16em;border-radius:.32em;background:#FF3D8B;box-shadow:0 0 0 3px #fff,0 6px 0 3px #8E295B;transform:rotate(-4deg)}
h1{position:absolute;left:58px;top:166px;font:800 ${size}px/.98 ${disp};letter-spacing:-.035em}p{position:absolute;left:64px;top:446px}
</style><div class="glow"></div><img src="${sun}" style="width:300px;left:910px;top:-70px"><img src="${blue}" style="width:230px;left:470px;top:-6px"><img src="${efi}" style="width:560px;left:606px;top:112px"><img src="${rose}" style="width:330px;left:930px;top:440px"><img src="${heart}" style="width:84px;left:1102px;top:318px"><img src="${star}" style="width:80px;left:676px;top:530px">
<div class="logo">L<b>efir</b>ia</div><h1>${a}<br>${b}</h1><p>${c}<br>${d}</p>`;
};
const icon = (round) => `<!doctype html><style>*{margin:0}body{width:512px;height:512px;background:transparent}div{width:512px;height:512px;border-radius:${round}px;overflow:hidden;position:relative;background:linear-gradient(180deg,#FF7DB0,#FFC98F)}img{position:absolute;width:480px;left:16px;top:20px}</style><div><img src="${head}"></div>`;

/** ICO из готовых PNG: заголовок, таблица, сами картинки. */
const ico = (pngs) => {
  const h = Buffer.alloc(6 + 16 * pngs.length);
  h.writeUInt16LE(1, 2); h.writeUInt16LE(pngs.length, 4);
  let off = h.length;
  pngs.forEach(([s, b], i) => { const o = 6 + 16 * i; h[o] = s; h[o + 1] = s; h.writeUInt16LE(1, o + 4); h.writeUInt16LE(32, o + 6); h.writeUInt32LE(b.length, o + 8); h.writeUInt32LE(off, o + 12); off += b.length; });
  return Buffer.concat([h, ...pngs.map(([, b]) => b)]);
};

const b = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
await mkdir(`${root}public/og`, { recursive: true });
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
for (const lang of Object.keys(TEXT)) {
  await p.setContent(card(lang), { waitUntil: 'load' }); await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: `${root}public/og/${lang}.jpg`, type: 'jpeg', quality: 86 });
}
const shot = async (size, round) => {
  const q = await b.newPage({ viewport: { width: 512, height: 512 } });
  await q.setContent(icon(round), { waitUntil: 'load' });
  const big = (await q.screenshot({ omitBackground: true })).toString('base64');
  await q.setViewportSize({ width: size, height: size });
  await q.setContent(`<style>*{margin:0}img{display:block}</style><img width="${size}" height="${size}" src="data:image/png;base64,${big}">`, { waitUntil: 'load' });
  const out = await q.screenshot({ omitBackground: true }); await q.close();
  return out;
};
await writeFile(`${root}public/icon.png`, await shot(192, 112));
await writeFile(`${root}public/apple-touch-icon.png`, await shot(180, 0)); // углы скругляет сам iPhone
await writeFile(`${root}public/favicon.ico`, ico([[32, await shot(32, 112)], [16, await shot(16, 112)]]));
await b.close();
