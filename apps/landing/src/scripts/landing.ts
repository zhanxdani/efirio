import Lenis from 'lenis';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import type { Dyn, Stage } from '../i18n/types';
import { clockText, dayPart, screenFor } from './guest';
import { talker } from './talk';

gsap.registerPlugin(ScrollTrigger);
/* на телефоне панель браузера прячется при прокрутке: такие «ресайзы» ScrollTrigger пропускает */
ScrollTrigger.config({ ignoreMobileResize: true });

type RGB = [number, number, number];
interface Sec { el: HTMLElement; id: string; h: number; top: RGB; bot: RGB; n: number; au: number; tok: number; y0: number; hh: number }

const q = <T extends Element = HTMLElement>(s: string, r: ParentNode = document): T => {
  const e = r.querySelector<T>(s);
  if (!e) throw new Error(`Нет элемента ${s}`);
  return e;
};
const qa = <T extends Element = HTMLElement>(s: string, r: ParentNode = document): T[] => [...r.querySelectorAll<T>(s)];
const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));
const sm = (t: number): number => t * t * (3 - 2 * t);
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
const toHex = (c: RGB): string => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const nb = (v: number): string => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } },
};

const ACC: [string, string, string, string, string][] = [
  ['пудра', '#FFB8D2', '#FFE3EE', '255,184,210', '#1C1530'],
  ['фуксия', '#FF3D8B', '#FFB8D2', '255,61,139', '#1C1530'],
  ['фиолет', '#7C52FF', '#CBBDFF', '124,82,255', '#FFFFFF'],
  ['кобальт', '#3366FF', '#ADC2FF', '51,102,255', '#FFFFFF'],
  ['изумруд', '#12B886', '#A8EBD4', '18,184,134', '#1C1530'],
  ['лайм', '#C6F432', '#ECFBB5', '198,244,50', '#1C1530'],
];

const ICONS: Record<string, string> = {
  voice: '<path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/>',
  food: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/>',
  script: '<path d="M6 4h12v16H6zM9 9h6M9 13h6M9 17h3"/>',
  spy: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  pilot: '<path d="M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4z"/>',
  lang: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  myvoice: '<path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/>',
  shorts: '<rect x="6" y="3" width="12" height="18" rx="3"/><path d="M10.5 9.5v5l4-2.5z"/>',
  edit: '<circle cx="6" cy="7" r="3"/><circle cx="6" cy="17" r="3"/><path d="M8.5 8.5L20 18M8.5 15.5L20 6"/>',
};
const RK: [string, Stage][] = [['voice', 'done'], ['food', 'done'], ['script', 'done'], ['spy', 'done'], ['pilot', 'now'], ['lang', 'next'], ['myvoice', 'next'], ['shorts', 'next'], ['edit', 'later']];

export function start(): void {
  const RM = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = document.documentElement;
  const T = JSON.parse(q('#dyn').textContent ?? '{}') as Dyn;
  /* записанные фразы Эфи: имя → адрес файла; пусто — говорит только текстом */
  const V = JSON.parse(q('#voices').textContent ?? '{}') as Record<string, string>;

  /* ---------- язык: запоминаем выбор, при первом визите берём язык телефона ---------- */
  const langEl = q('#lang'), langBtn = q('#langBtn');
  langBtn.addEventListener('click', (e) => { e.stopPropagation(); langBtn.setAttribute('aria-expanded', String(langEl.classList.toggle('open'))); });
  document.addEventListener('click', (e) => { if (!langEl.contains(e.target as Node)) { langEl.classList.remove('open'); langBtn.setAttribute('aria-expanded', 'false'); } });
  qa<HTMLAnchorElement>('.lang-menu a').forEach((a) => a.addEventListener('click', () => store.set('lf-lang', a.dataset.l ?? 'ru')));
  if (location.pathname === '/') {
    const saved = store.get('lf-lang');
    const nav = navigator.language.toLowerCase();
    const want = saved ?? (nav.startsWith('ky') ? 'ky' : nav.startsWith('kk') ? 'kk' : 'ru');
    if (want === 'ky' || want === 'kk') { location.replace(`/${want}/`); return; }
  }

  /* ---------- плавная прокрутка ---------- */
  /* Lenis включаем в самом конце, когда всё уже готово (см. ниже) */
  let lenis: Lenis | null = null;

  /* ---------- цвет Эфи ---------- */
  const sws = q('#sws');
  sws.innerHTML = ACC.map((a, i) => `<button style="--c:${a[1]}" aria-label="${a[0]}" data-k="${i}"></button>`).join('');
  const setAcc = (i: number): void => {
    const a = ACC[i];
    root.style.setProperty('--fx', a[1]); root.style.setProperty('--fx2', a[2]); root.style.setProperty('--fx-rgb', a[3]); root.style.setProperty('--on-fx', a[4]);
    qa('button', sws).forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)));
    store.set('lf-acc', String(i));
  };
  sws.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLElement>('button'); if (b) setAcc(Number(b.dataset.k)); });
  const savedAcc = Number(store.get('lf-acc') ?? 1);
  setAcc(ACC[savedAcc] ? savedAcc : 1);

  /* ---------- звёзды: четыре слоя мерцают вразнобой, плюс искры-вспышки ---------- */
  const field = (n: number, big: number): string => Array.from({ length: n }, () => `${Math.round(Math.random() * innerWidth)}px ${Math.round(Math.random() * innerHeight * 0.88)}px 0 ${Math.random() < big ? 1 : 0}px rgba(255,255,255,${(0.45 + Math.random() * 0.55).toFixed(2)})`).join(',');
  const starsBox = q('#stars');
  qa('.sl', starsBox).forEach((el, i) => { el.style.boxShadow = field([50, 26, 20, 16][i] ?? 10, i ? 0.35 : 0.08); });
  for (let i = 0; i < 11; i++) {
    const s = document.createElement('span');
    s.className = 'spk';
    const d = 4 + Math.random() * 5;
    s.style.cssText = `left:${(Math.random() * 94).toFixed(1)}%;top:${(Math.random() * 80).toFixed(1)}%;--s:${(10 + Math.random() * 16).toFixed(0)}px;--d:${d.toFixed(1)}s;--dl:${(-Math.random() * d).toFixed(1)}s`;
    s.innerHTML = '<i></i>';
    starsBox.append(s);
  }

  /* ---------- подсказки на графике ---------- */
  const chart = q('#chart'), tip = q('#tip');
  let tipK = -1;
  const showTip = (k: number): void => {
    tipK = k;
    const b = q(`.hit[data-k="${k}"]`, chart);
    qa('.hit', chart).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    tip.innerHTML = `<b>${T.WHYT}</b>${T.WHY[k]}`;
    const tw = 236, bx = b.offsetLeft + b.offsetWidth / 2;
    tip.style.left = `${clamp(bx - tw / 2, -4, chart.clientWidth - tw + 4)}px`;
    tip.classList.add('on');
  };
  chart.addEventListener('click', (e) => { const b = (e.target as Element).closest<HTMLElement>('.hit'); if (b) showTip(Number(b.dataset.k)); });
  addEventListener('resize', () => { if (tipK >= 0) showTip(tipK); });

  /* ---------- реакции вместо пузырей: лайки, просмотры, комментарии, подписчики ---------- */
  const RX: [string, string][] = [
    ['h', '<path d="M12 21s-7.5-4.6-9.6-9.1C.9 8.6 3 5 6.6 5c2 0 3.3 1 4.1 2.3h2.6C14.1 6 15.4 5 17.4 5 21 5 23.1 8.6 21.6 11.9 19.5 16.4 12 21 12 21z"/>'],
    ['p', '<path d="M7 4.5v15l13-7.5z"/>'],
    ['c', '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>'],
    ['u', '<circle cx="9" cy="8" r="4"/><path d="M1.5 21c0-4.4 3.4-7 7.5-7s7.5 2.6 7.5 7z"/><rect x="18" y="6" width="2.4" height="8" rx="1.2"/><rect x="15.2" y="8.8" width="8" height="2.4" rx="1.2"/>'],
  ];
  const NUMS = ['1,2K', '+48', '18K', '356', '+12', '4,7K', '+230', '92'];
  /* летают только по полям широкого экрана (уже 1320 px их прячет CSS), чтобы не заходить на текст */
  qa('.reacts').forEach((box, bi) => {
    const n = bi ? 5 : 6;
    for (let i = 0; i < n; i++) {
      const [k, svg] = RX[i % RX.length];
      const el = document.createElement('span');
      const d = 9 + Math.random() * 6;
      el.className = `rx ${k}`;
      el.style.cssText = `--x:calc(50% ${i % 2 ? '+ ' : '- '}${Math.round(i % 2 ? 566 + Math.random() * 14 : 652 - Math.random() * 14)}px);--d:${d.toFixed(1)}s;--dl:${(-(i / n) * d - Math.random()).toFixed(1)}s`;
      el.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${svg}</svg>${NUMS[(i + bi * 3) % NUMS.length]}`;
      box.append(el);
    }
  });

  /* ---------- выборы: ниша, блюдо, место ---------- */
  const press = (box: HTMLElement, k: number): void => qa('button', box).forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.k) === k)));
  const replay = (list: [HTMLElement, number?][]): void => {
    list.forEach(([e]) => { e.style.animation = 'none'; });
    void document.body.offsetWidth;
    list.forEach(([e, d]) => { e.style.animation = ''; if (d !== undefined) e.style.animationDelay = `${d}s`; });
  };
  let ni = 0, fi = 0, sentN = 1;
  const niches = q('#niches');
  niches.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b || Number(b.dataset.k) === ni) return;
    ni = Number(b.dataset.k); press(niches, ni);
    const topics = q('#topics');
    topics.innerHTML = T.NICHE[ni][1].map((s, j) => `<li class="seq" style="--a:liIn;--d:${(2.45 + j * 0.2).toFixed(2)}s">${s}</li>`).join('');
    q('#sentS').textContent = `${T.SCRIPT} «${T.NICHE[ni][1][0]}»`;
    replay([[q('#push'), 0], [q('#typing'), 0.1], [q('#tgm'), 1.2], ...qa('li', topics).map((li, j): [HTMLElement, number] => [li, 1.45 + j * 0.15])]);
  });
  const grams = (v: number): string => (v < 1 ? v.toFixed(1).replace('.', ',') : String(Math.round(v)));
  const setMacros = (k: number): void => {
    const f = T.FOOD[k];
    qa('[data-m]').forEach((b) => {
      const m = Number(b.dataset.m), v = [f[4], f[5], f[6]][m] ?? 0;
      b.textContent = `${grams(v)} г`;
      const em = b.parentElement?.querySelector<HTMLElement>('em');
      if (em) em.style.width = `${Math.min(100, (v / 70) * 100).toFixed(0)}%`;
    });
  };
  const foods = q('#foods');
  foods.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLElement>('button');
    if (!b || Number(b.dataset.k) === fi) return;
    fi = Number(b.dataset.k); press(foods, fi);
    const f = T.FOOD[fi];
    q('#lbl').textContent = f[1]; q('#aib').textContent = f[2]; q('#plate').dataset.f = String(fi);
    setMacros(fi);
    replay([[q('#scan'), 0.15], [q('#lbl'), 1.5], [q('#aib'), 1.8]]);
    const o = secById('cam'); o.tok++; void kcal(o, o.tok, 1900);
  });
  const fly = q<SVGAnimationElement>('#fly');
  let sentK = 0;
  q('#again').addEventListener('click', () => {
    sentN++; q<SVGTextElement>('#badgeN').textContent = String(sentN);
    const [title, sub] = T.SENT[sentK % T.SENT.length];
    sentK++;
    q('#sentT').textContent = title; q('#sentS').textContent = sub;
    replay([[q('.flight .tm')], [q('.flight .plane')], [q('.flight .badge')], [q('.flight .wig')], [q('#sentCard'), 0.9], [q('.sent .ck'), 1.15]]);
    try { fly.beginElement(); } catch { /* SMIL недоступен */ }
  });

  /* ---------- «островок» из часов: фраза от Эфи ---------- */
  const island = q('#island'), clockBtn = q('#clockBtn'), isMsg = q('#isMsg'), isTime = q('#isTime'), clockT = q('#clockt');
  let isK = Math.floor(Math.random() * T.ISLAND.length), isOpen = false, isTimer = 0;
  if (!store.get('lf-island')) clockBtn.classList.add('hint');
  const placeAt = (r: DOMRect): void => {
    island.style.left = `${r.left}px`; island.style.top = `${r.top}px`;
    island.style.width = `${r.width}px`; island.style.height = `${r.height}px`; island.style.borderRadius = `${r.height / 2}px`;
  };
  const closeIsland = (): void => {
    if (!isOpen) return;
    isOpen = false; island.classList.remove('open');
    placeAt(clockBtn.getBoundingClientRect());
    setTimeout(() => { if (!isOpen) island.classList.remove('show'); }, 480);
  };
  const nextPhrase = (): string => T.ISLAND[isK++ % T.ISLAND.length];
  const openIsland = (): void => {
    const r = clockBtn.getBoundingClientRect();
    isMsg.textContent = nextPhrase(); isTime.textContent = clockT.textContent ?? '';
    if (!isOpen) { island.classList.remove('open'); placeAt(r); island.classList.add('show'); void island.offsetWidth; }
    const w = Math.min(innerWidth - 24, 390);
    island.style.left = `${(innerWidth - w) / 2}px`; island.style.top = `${r.top}px`;
    island.style.width = `${w}px`; island.style.height = '108px'; island.style.borderRadius = '30px';
    island.classList.add('open'); isOpen = true;
    clockBtn.classList.remove('hint'); store.set('lf-island', '1');
    clearTimeout(isTimer); isTimer = window.setTimeout(closeIsland, 6500);
  };
  clockBtn.addEventListener('click', (e) => { e.stopPropagation(); if (isOpen) closeIsland(); else openIsland(); });
  island.addEventListener('click', (e) => {
    e.stopPropagation();
    isMsg.classList.add('out');
    setTimeout(() => { isMsg.textContent = nextPhrase(); isMsg.classList.remove('out'); }, 200);
    clearTimeout(isTimer); isTimer = window.setTimeout(closeIsland, 6500);
  });
  document.addEventListener('click', closeIsland);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeIsland(); });

  /* ---------- секции и небо ---------- */
  const SEC: Sec[] = qa('main>section').map((el) => ({
    el, id: el.id, h: Number(el.dataset.h), top: hex(el.dataset.top ?? '#FFFFFF'), bot: hex(el.dataset.bot ?? '#FFFFFF'),
    n: el.hasAttribute('data-night') ? 1 : 0, au: Number(el.dataset.aurora ?? 0), tok: 0, y0: 0, hh: 1,
  }));
  const secById = (id: string): Sec => SEC.find((s) => s.id === id) ?? SEC[0];
  const fmt = (h: number): string => { const m = Math.round(h * 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const bars = q('#bars');
  bars.innerHTML = SEC.map((o) => `<button aria-label="${fmt(o.h % 24)}" title="${fmt(o.h % 24)}"><i><b></b></i></button>`).join('');
  const barB = qa('b', bars);
  const goTo = (j: number): void => {
    const o = SEC[clamp(j, 0, SEC.length - 1)];
    if (lenis) lenis.scrollTo(o.el); else scrollTo({ top: o.y0 });
  };
  qa('button', bars).forEach((b, j) => b.addEventListener('click', () => goTo(j)));
  addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const c = scrollY + innerHeight / 2;
    let cur = 0;
    SEC.forEach((o, j) => { if (c >= o.y0) cur = j; });
    goTo(cur + (e.key === 'ArrowRight' ? 1 : -1)); e.preventDefault();
  });

  const stars = starsBox, clock = q('#clockt');
  const skyEl = q('#sky'), hdr = q('#hdr'), aurora = q('#aurora');
  let lastAu = -1, lastN = -1, lastSx = 9, lastSh = 9;
  const meta = q<HTMLMetaElement>('meta[name=theme-color]');
  let A: number[] = [], queued = false, lastSky = '', lastNight: boolean | null = null, lastClock = '', lastSi = -1;
  /* высота экрана меняется, когда Safari прячет панель с адресом; для расчётов берём устойчивую, обновляем только при смене ширины */
  let VH = innerHeight, lastW = innerWidth;
  function req(): void { if (!queued) { queued = true; requestAnimationFrame(frame); } }
  function frame(): void {
    queued = false;
    const y = scrollY, H = VH;
    let i = 0;
    while (i < A.length - 2 && y >= A[i + 1]) i++;
    const tt = clamp((y - A[i]) / (A[i + 1] - A[i])), e = sm(clamp((tt - 0.3) / 0.4));
    const a = SEC[i], b = SEC[i + 1];
    const topC = mix(a.top, b.top, e), botC = mix(a.bot, b.bot, e), top = toHex(topC), bot = toHex(botC);
    /* красим только сам фон и шапку: переменные на :root заставляли пересчитывать стили всей страницы на каждом кадре */
    if (top + bot !== lastSky) {
      lastSky = top + bot;
      skyEl.style.background = `linear-gradient(180deg,${top},${bot})`;
      hdr.style.background = `linear-gradient(180deg,${top} 64%,rgba(0,0,0,0))`;
      document.body.style.backgroundColor = bot;
    }
    /* цвет панели браузера меняем только при смене экрана, а не на каждом кадре: так панель Safari не дёргается */
    const si = tt < 0.5 ? i : i + 1;
    if (si !== lastSi) { lastSi = si; meta.content = toHex(SEC[si].top); }
    const n = a.n + (b.n - a.n) * e, au = a.au + (b.au - a.au) * e;
    if (Math.abs(n - lastN) > 0.002) {
      lastN = n;
      stars.style.opacity = n.toFixed(3); stars.classList.toggle('off', n < 0.01);
    }
    if (Math.abs(au - lastAu) > 0.002) { lastAu = au; aurora.style.opacity = au.toFixed(3); aurora.classList.toggle('off', au < 0.01); }
    const night = n > 0.5;
    if (night !== lastNight) { lastNight = night; hdr.classList.toggle('night', night); }
    const h = a.h + (b.h - a.h) * tt, txt = fmt(h);
    if (txt !== lastClock) { lastClock = txt; clock.textContent = txt; }
    /* где сейчас солнце: от него падает тень у кнопок */
    const hd = h % 24, sunX = 0.1 + (0.8 * (hd - 6)) / 13.6;
    const sx = Math.round(clamp((sunX - 0.5) * 2, -1, 1) * 4) / 4, sh = Math.round((1 - n) * 4) / 4;
    if (sx !== lastSx || sh !== lastSh) { lastSx = sx; lastSh = sh; root.style.setProperty('--sx', String(sx)); root.style.setProperty('--sh', String(sh)); }
    SEC.forEach((o, j) => { barB[j].style.transform = `scaleX(${clamp((y + H / 2 - o.y0) / o.hh).toFixed(3)})`; });
    roadFrame();
  }

  /* ---------- сценарии экранов ---------- */
  const countTo = (el: HTMLElement, from: number, to: number, dur: number, o: Sec, tok: number): void => {
    const t0 = performance.now();
    const step = (now: number): void => {
      if (o.tok !== tok) return;
      const p = clamp((now - t0) / dur);
      el.textContent = nb(Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3))));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  /* ---------- голос Эфи ---------- */
  /* звук — только по нажатию; «без звука» запоминается. Говорит всегда кто-то один: speaker — его экран */
  let muted = store.get('lf-mute') === '1', speaker: Sec | null = null;
  const talk = talker(() => muted);
  const setMute = (on: boolean): void => {
    muted = on; talk.mute(on);
    qa('[data-mute]').forEach((b) => { b.classList.toggle('off', on); q('span', b).textContent = (on ? b.dataset.on : b.dataset.off) ?? ''; });
  };
  setMute(muted);
  qa('[data-mute]').forEach((b) => b.addEventListener('click', () => { setMute(!muted); store.set('lf-mute', muted ? '1' : '0'); }));
  document.addEventListener('visibilitychange', () => { if (document.hidden) talk.stop(); });

  /** Фраза по словам: сказанные, текущее и следующие. */
  const karaoke = (box: HTMLElement, text: string): ((i: number) => void) => {
    box.innerHTML = text.split(' ').map((w) => `<span>${w}</span>`).join(' ');
    const sp = qa('span', box);
    return (i) => sp.forEach((x, j) => { x.className = j < i || RM ? 'said' : j === i ? 'now' : ''; });
  };

  /* первый экран: приветствие по часам гостя, дальше фразы по кругу */
  const part = dayPart(new Date().getHours());
  const PH = [T.HI[part], ...T.PH], PV = [`hi_${part}`, ...T.PH.map((_, k) => `ph_${k + 1}`)];
  let vk = 0, heard = false;
  const card = q('#voice'), subs = q('#subs');
  karaoke(subs, PH[0])(99);
  /* место под фразу — по самой длинной: иначе карточка меняла бы высоту и страница под ней прыгала */
  const fitSubs = (): void => {
    const c = document.createElement('p');
    c.className = 'subs'; c.style.cssText = `position:absolute;visibility:hidden;min-height:0;width:${subs.clientWidth}px`;
    card.append(c);
    const hs = PH.map((x) => { karaoke(c, x); return c.offsetHeight; });
    c.remove();
    subs.style.minHeight = `${Math.max(...hs)}px`;
  };
  const phrase = (o: Sec, loud: boolean): Promise<void> => new Promise((done) => {
    const word = karaoke(subs, PH[vk]), last = PH[vk].split(' ').length;
    speaker = o; card.classList.add('talk');
    talk.play({ text: PH[vk], src: loud ? V[PV[vk]] : undefined }, { word, end: () => { word(last); card.classList.remove('talk'); done(); } });
  });
  const voice = async (o: Sec, tok: number, loud = false): Promise<void> => {
    if (RM && !loud) return;
    if (!loud) await sleep(1300);
    while (o.tok === tok) {
      await phrase(o, loud);
      loud = false;
      if (RM) return;
      await sleep(1700);
      if (o.tok !== tok) return;
      vk = (vk + 1) % PH.length;
    }
  };
  q('#orb').addEventListener('click', () => {
    const o = SEC[0];
    /* первое нажатие при записанном голосе — всегда приветствие, потом следующая фраза */
    vk = V[PV[0]] && !heard ? 0 : (vk + 1) % PH.length;
    heard = true; o.tok++; void voice(o, o.tok, true);
  });

  /* остальные экраны: нажал на Эфи — сказала фразу, нажал ещё раз — замолчала */
  qa('.efi').forEach((el) => {
    const o = SEC.find((x) => x.el.contains(el)) ?? SEC[0], p = q('.efi-say p', el), text = p.textContent ?? '';
    let hide = 0;
    q('.efi-b', el).addEventListener('click', () => {
      if (el.classList.contains('talk')) { talk.stop(); clearTimeout(hide); el.classList.remove('on'); return; }
      clearTimeout(hide); SEC[0].tok++;
      const word = karaoke(p, text);
      el.classList.add('on', 'talk');
      talk.play({ text, src: V[el.dataset.say ?? ''] }, {
        word,
        end: () => { p.textContent = text; el.classList.remove('talk'); hide = window.setTimeout(() => el.classList.remove('on'), 2600); },
      });
      speaker = o;
    });
  });

  /* ---------- время гостя ---------- */
  const nowT = q('#nowT');
  const tickNow = (): void => { nowT.textContent = clockText(new Date()); };
  tickNow(); setInterval(tickNow, 20000);
  q('#nowB').addEventListener('click', () => { const d = new Date(), id = screenFor(d.getHours() + d.getMinutes() / 60); goTo(SEC.findIndex((x) => x.id === id)); });
  const kcal = async (o: Sec, tok: number, wait: number): Promise<void> => {
    const el = q('#kc'), bar = q('#kbar'), left = 1450 - T.FOOD[fi][3];
    if (RM) { el.textContent = nb(left); bar.style.width = `${left / 18}%`; return; }
    el.textContent = nb(1450); bar.style.width = `${1450 / 18}%`;
    await sleep(wait);
    if (o.tok !== tok) return;
    bar.style.width = `${(left / 18).toFixed(1)}%`;
    countTo(el, 1450, left, 1000, o, tok);
  };
  const focusEl = q('#focus');
  focusEl.addEventListener('animationiteration', () => {
    focusEl.style.setProperty('--fx-x', `${(35 + Math.random() * 30).toFixed(0)}%`);
    focusEl.style.setProperty('--fy', `${(22 + Math.random() * 22).toFixed(0)}%`);
  });
  const prompter = async (o: Sec, tok: number): Promise<void> => {
    if (RM) return;
    const win = q('#pwin'), box = q('#plines'), rec = q('#rect'), tipEl = q('#stip'), t0 = Date.now() + 1200;
    let i = 0, tk = 0;
    await sleep(1300);
    if (o.tok !== tok) return;
    const tick = setInterval(() => {
      if (o.tok !== tok) { clearInterval(tick); return; }
      rec.textContent = `00:${String(Math.max(0, Math.floor((Date.now() - t0) / 1000)) % 60).padStart(2, '0')}`;
    }, 250);
    while (o.tok === tok) {
      const ls = qa('p', box);
      i %= ls.length;
      ls.forEach((l, j) => l.classList.toggle('on', j === i));
      const l = ls[i];
      box.style.transform = `translateY(${(win.clientHeight / 2 - l.offsetTop - l.offsetHeight / 2).toFixed(1)}px)`;
      if (i % 2 === 1) {
        tk = (tk + 1) % T.TIPS.length;
        tipEl.classList.add('out');
        const next = T.TIPS[tk];
        setTimeout(() => { tipEl.textContent = next; tipEl.classList.remove('out'); }, 260);
      }
      await sleep(1800);
      i++;
    }
  };
  const counters = async (o: Sec, tok: number): Promise<void> => {
    const els = qa('[data-count]');
    if (RM) return;
    els.forEach((e) => { e.textContent = '0'; });
    await sleep(2000);
    if (o.tok !== tok) return;
    els.forEach((e) => countTo(e, 0, Number(e.dataset.count), 1100, o, tok));
  };
  const enter = (o: Sec): void => {
    const tok = o.tok;
    if (o.id === 'hero') void voice(o, tok);
    if (o.id === 'cam') void kcal(o, tok, 3500);
    if (o.id === 'shoot') void prompter(o, tok);
    if (o.id === 'night') void counters(o, tok);
    if (o.id === 'send' && !RM) { try { fly.beginElement(); } catch { /* SMIL недоступен */ } }
  };
  const io = new IntersectionObserver((es) => es.forEach((en) => {
    const o = SEC.find((s) => s.el === en.target);
    if (!o) return;
    const on = o.el.classList.contains('in');
    if (en.intersectionRatio >= 0.25 && !on) { o.el.classList.add('in'); o.tok++; enter(o); }
    else if (!en.isIntersecting && on) { o.el.classList.remove('in'); o.tok++; }
    /* экран почти ушёл — Эфи замолкает, а не договаривает в спину */
    if (en.intersectionRatio < 0.25 && speaker === o) { speaker = null; talk.stop(); }
  }), { threshold: [0, 0.25] });

  /* ---------- дорога ---------- */
  const XS = [40, 76, 40, 18, 40, 76, 40, 18, 40], STEP = 104, TOP = 44;
  const road = q('#roadmap'), det = q('#rdetail');
  let pts: [number, number][] = [], Ls: number[] = [0], rDone: SVGPathElement | null = null, rGlow: SVGPathElement | null = null, comet: HTMLDivElement | null = null;
  let nodes: { b: HTMLButtonElement; l: HTMLSpanElement }[] = [], sel = 4, manual = false, tapY = 0, lastK: number | null = null, roadW = 0;
  road.style.height = `${TOP * 2 + STEP * (RK.length - 1)}px`;
  const seg = (a: number, b: number): string => {
    let d = `M${pts[a][0]} ${pts[a][1]}`;
    for (let i = a + 1; i <= b; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; d += ` C${x0} ${y0 + STEP / 2} ${x1} ${y1 - STEP / 2} ${x1} ${y1}`; }
    return d;
  };
  const pick = (i: number, quiet = false): void => {
    sel = i;
    const st = RK[i][1], [title, d] = T.ROAD[i];
    nodes.forEach((n, j) => n.b.setAttribute('aria-pressed', String(j === i)));
    det.innerHTML = `<div class="${quiet ? '' : 'rd-in'}"><span class="chip ${st}">${T.ST[st]}</span><h3>${title}</h3><p>${d}</p></div>`;
  };
  function drawRoad(): void {
    const w = road.clientWidth;
    if (!w || w === roadW) return;
    roadW = w;
    pts = XS.map((x, i): [number, number] => [(x / 100) * w, TOP + i * STEP]);
    road.innerHTML = `<svg aria-hidden="true"><path class="r-all" d="${seg(0, 8)}"/><path class="r-glow" d="${seg(0, 4)}"/><path class="r-done" d="${seg(0, 4)}"/></svg><div class="comet" aria-hidden="true"></div>`;
    const svg = q<SVGSVGElement>('svg', road);
    rGlow = q<SVGPathElement>('.r-glow', svg); rDone = q<SVGPathElement>('.r-done', svg); comet = q<HTMLDivElement>('.comet', road);
    const tmp = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.append(tmp);
    Ls = [0];
    for (let i = 1; i <= 4; i++) { tmp.setAttribute('d', seg(0, i)); Ls.push(tmp.getTotalLength()); }
    tmp.remove();
    [rGlow, rDone].forEach((p) => { p.style.strokeDasharray = `${Ls[4]} ${Ls[4]}`; });
    nodes = RK.map(([ic, st], i) => {
      const [x, y] = pts[i], title = T.ROAD[i][0];
      const b = document.createElement('button');
      b.className = `node ${st}`; b.style.left = `${x}px`; b.style.top = `${y}px`;
      b.setAttribute('aria-label', `${title}, ${T.ST[st]}`);
      b.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[ic]}</svg>`;
      b.addEventListener('click', () => { manual = true; tapY = scrollY; pick(i); });
      const l = document.createElement('span');
      l.className = 'nlabel'; l.innerHTML = `${title}<small>${T.ST[st]}</small>`; l.style.top = `${y}px`;
      if (XS[i] > 60) { l.style.right = `${w - x + 44}px`; l.style.textAlign = 'right'; l.style.setProperty('--dx', '12px'); }
      else { l.style.left = `${x + 44}px`; l.style.setProperty('--dx', '-12px'); }
      road.append(b, l);
      return { b, l };
    });
    lastK = null; pick(sel, true); roadFrame();
  }
  function roadFrame(): void {
    if (!rDone || !rGlow || !comet) return;
    const r = road.getBoundingClientRect();
    const k = RM ? 9 : (VH * 0.62 - r.top - TOP) / STEP;
    if (lastK !== null && Math.abs(k - lastK) < 0.004) return;
    lastK = k;
    const kk = clamp(k, 0, 4), i = Math.min(3, Math.floor(kk)), len = Ls[i] + (Ls[i + 1] - Ls[i]) * (kk - i);
    const off = (Ls[4] - len).toFixed(1);
    rDone.style.strokeDashoffset = off; rGlow.style.strokeDashoffset = off;
    const p = rDone.getPointAtLength(len);
    comet.style.transform = `translate3d(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px,0)`;
    comet.style.opacity = k > -0.2 ? '1' : '0';
    nodes.forEach((n, j) => { const on = k >= j - (j <= 4 ? 0.04 : 0.4); n.b.classList.toggle('on', on); n.l.classList.toggle('on', on); });
    if (manual && Math.abs(scrollY - tapY) > 180) manual = false;
    if (!manual) { const s = clamp(Math.round(k), 0, 8); if (s !== sel) pick(s); }
  }

  /* ---------- бесшовность: текст и карточки ведёт прокрутка ---------- */
  /* Пальцем страницу прокручивает сам браузер, не дожидаясь скрипта: сдвинутая скриптом карточка дрожит и отстаёт.
     Поэтому на телефоне и планшете скрипт ничего не двигает, текст только проявляется. */
  const touch = matchMedia('(pointer: coarse), (max-width: 899px)').matches;
  if (!RM) {
    qa('section .txt').forEach((el) => {
      gsap.fromTo(el, { autoAlpha: 0, y: touch ? 0 : 60 }, { autoAlpha: 1, y: 0, ease: 'none', scrollTrigger: { trigger: el, start: 'top 95%', end: 'top 55%', scrub: true } });
    });
    if (!touch) qa('section .side').forEach((el) => {
      gsap.fromTo(el, { y: 70 }, { y: -70, ease: 'none', scrollTrigger: { trigger: el.closest('section') ?? el, start: 'top bottom', end: 'bottom top', scrub: true } });
    });
  }

  /* ---------- замеры и запуск ---------- */
  const fitReels = (): void => {
    qa('.dg').forEach((dg) => {
      const m = document.createElement('span');
      m.textContent = dg.dataset.n ?? '0';
      m.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
      dg.parentElement?.append(m);
      dg.style.width = `${(m.getBoundingClientRect().width / parseFloat(getComputedStyle(dg).fontSize)).toFixed(3)}em`;
      m.remove();
    });
  };
  const measure = (): void => {
    VH = innerHeight; lastW = innerWidth;
    fitReels(); fitSubs();
    SEC.forEach((o) => { o.y0 = o.el.offsetTop; o.hh = o.el.offsetHeight; });
    A = SEC.map((o) => o.y0 + o.hh / 2 - VH / 2);
    qa('.reacts').forEach((b) => b.style.setProperty('--rise', `${(b.parentElement?.offsetHeight ?? innerHeight) + 120}px`));
    drawRoad(); lastK = null; req();
    ScrollTrigger.refresh();
  };
  if (!RM) {
    const l = new Lenis({ lerp: 0.1, anchors: true, autoRaf: false });
    lenis = l;
    l.on('scroll', () => { ScrollTrigger.update(); req(); });
    gsap.ticker.add((time) => l.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);
  }

  /* ---------- «О нас»: окно из подвала; страница под ним не прокручивается ---------- */
  const about = q<HTMLDialogElement>('#about');
  const openAbout = (): void => {
    if (about.open) return;
    about.showModal(); about.scrollTop = 0;
    root.classList.add('modal'); lenis?.stop();
  };
  about.addEventListener('close', () => { root.classList.remove('modal'); lenis?.start(); });
  q('#aboutBtn').addEventListener('click', (e) => { e.stopPropagation(); openAbout(); });
  q('#aboutX').addEventListener('click', () => about.close());
  /* нажатие мимо окна (по затемнению) закрывает его */
  about.addEventListener('click', (e) => { if (e.target === about) about.close(); });
  /* ссылка …/#about открывает окно и при загрузке, и на уже открытой странице */
  if (location.hash === '#about') openAbout();
  addEventListener('hashchange', () => { if (location.hash === '#about') openAbout(); });
  SEC.forEach((o) => io.observe(o.el));
  SEC.forEach((o) => {
    const r = o.el.getBoundingClientRect(), vis = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    if (vis >= Math.min(r.height, innerHeight) * 0.25) { o.el.classList.add('in'); o.tok++; enter(o); }
  });
  addEventListener('scroll', req, { passive: true });
  /* пересчитываем сайт только если реально сменилась ширина или высота сильно (поворот, окно на компьютере).
     Прятанье панели Safari при прокрутке (~50–100 px по высоте) больше не перестраивает дорогу и триггеры: из-за этого сайт запинался */
  addEventListener('resize', () => {
    if (innerWidth === lastW && Math.abs(innerHeight - VH) < 160) { req(); return; }
    roadW = 0; measure();
  });
  addEventListener('load', measure);
  /* открытый ответ меняет высоту экрана: дальше всё сдвинулось, места экранов считаем заново */
  let faqQ = 0;
  qa('#faqs details').forEach((d) => d.addEventListener('toggle', () => { cancelAnimationFrame(faqQ); faqQ = requestAnimationFrame(measure); }));
  /* 3D-картинки догружаем заранее, как только страница готова: иначе при быстрой прокрутке они появлялись бы на ходу */
  const early = (): void => qa<HTMLImageElement>('img.o3,.efi img').forEach((i) => { if (i.offsetWidth) i.loading = 'eager'; });
  if (document.readyState === 'complete') early(); else addEventListener('load', early);
  void document.fonts.ready.then(measure);
  measure();
}
