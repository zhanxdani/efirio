/** Живое 3D-небо лендинга: солнце, луна, облака, звёзды и предметы дня. Один холст за контентом.
 *  Время суток и цвета считает `landing.ts` и кладёт в `SKY`; здесь только рисование.
 *  Единицы сцены — пиксели экрана: плоскость z = 0 совпадает с экраном, поэтому предметы встают ровно на свои якоря в вёрстке.
 *  Модели — `public/models/day.glb` (собирает `models/build.py` в Blender). */
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight, FrontSide, Group, HemisphereLight,
  Mesh, MeshStandardMaterial, NoToneMapping, Object3D, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Points, Scene,
  ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector3, WebGLRenderer,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { SKY, type RGB } from './skyState';

export interface Sky3dOptions {
  /** Человек просил меньше движения: предметы стоят, кадр рисуется только при прокрутке. */
  reduced: boolean;
  /** Не выключать сцену при низкой частоте кадров (для снимков в браузере без видеокарты). */
  force: boolean;
  /** Сцену пришлось выключить: вернуть обычное небо. */
  onFail: () => void;
  /** Первый кадр с моделями нарисован: обычные солнце, луну и облака можно спрятать. */
  onReady: () => void;
}

const FOV = 30;
const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));
const smooth = (t: number): number => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const WHITE = new Color(1, 1, 1);

/** Свой генератор случайных чисел: раскладка облаков и звёзд одна и та же при каждом заходе. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function glowTexture(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,.55)');
    r.addColorStop(0.6, 'rgba(255,255,255,.14)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/* ---------- что делает каждый предмет ---------- */
interface Part { o: Object3D; p: Vector3; s: Vector3; rz: number }
interface Item {
  el: HTMLElement; kind: string; pivot: Group; tilt: Group; model: Object3D; parts: Record<string, Part>;
  x: number; y: number; size: number; seed: number; vis: number; clapAt: number;
}
interface Kind { model: string; rot: [number, number, number]; k: number; bob: number; anim?: (it: Item, t: number) => void }

const part = (it: Item, name: string): Part | undefined => it.parts[name];

const KINDS: Record<string, Kind> = {
  cup: {
    model: 'cup', rot: [0.42, -0.55, 0.04], k: 1.3, bob: 0.035,
    anim(it, t) {
      it.model.rotation.y = Math.sin(t * 0.5) * 0.22;
      for (let i = 1; i <= 3; i++) {
        const p = part(it, `steam${i}`);
        if (!p) continue;
        const ph = (t * 0.22 + i / 3) % 1, k = Math.sin(Math.PI * ph);
        p.o.position.set(p.p.x + Math.sin(t * 1.4 + i * 2.1) * 0.05, p.p.y + (ph - 0.5) * 0.42, p.p.z);
        p.o.scale.copy(p.s).multiplyScalar(0.15 + 0.95 * k);
      }
    },
  },
  plate: { model: 'plate', rot: [0.92, 0, 0.06], k: 1.2, bob: 0.03, anim(it, t) { it.model.rotation.y = t * 0.32; } },
  clapper: {
    model: 'clapper', rot: [0.1, -0.42, -0.07], k: 1.15, bob: 0.03,
    anim(it, t) {
      const arm = part(it, 'clap_arm');
      if (!arm) return;
      /* хлопает, когда экран появился, и потом каждые шесть секунд */
      const d = (t - it.clapAt) % 6;
      const shut = d < 0.1 ? d / 0.1 : d < 0.3 ? 1 : d < 0.95 ? 1 - smooth((d - 0.3) / 0.65) : 0;
      arm.o.rotation.z = arm.rz * (1 - shut);
    },
  },
  plane: {
    model: 'plane', rot: [0.5, -1.05, 0.38], k: 1.2, bob: 0.05,
    anim(it, t) {
      const a = t * 0.7 + it.seed;
      it.pivot.position.x += Math.sin(a) * it.size * 0.16;
      it.pivot.position.y += Math.sin(a * 1.6 + 1) * it.size * 0.07;
      it.model.rotation.z = Math.cos(a) * 0.3;
      it.model.rotation.x = Math.cos(a * 1.6 + 1) * 0.16;
    },
  },
  telescope: { model: 'telescope', rot: [0.12, 0.2, 0], k: 1.3, bob: 0.02, anim(it, t) { it.model.rotation.y = Math.sin(t * 0.32) * 0.4; } },
  heart: {
    model: 'heart', rot: [0, 0, 0], k: 0.95, bob: 0.09,
    anim(it, t) { it.model.rotation.y = Math.sin(t * 0.8 + it.seed) * 0.55; it.model.rotation.z = Math.sin(t * 0.55 + it.seed * 2) * 0.2; },
  },
  star: {
    model: 'star', rot: [0, 0, 0], k: 0.95, bob: 0.08,
    anim(it, t) { it.model.rotation.y = Math.sin(t * 0.6 + it.seed) * 0.5; it.model.rotation.z = Math.sin(t * 0.4 + it.seed) * 0.3; },
  },
};

interface Cloud { o: Object3D; u: number; v: number; z: number; w: number; sp: number; par: number; ph: number }

/** Положение элемента на странице без учёта transform: анимации появления не сдвигают якорь. */
function pagePos(el: HTMLElement): [number, number] {
  let x = 0, y = 0;
  for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) { x += e.offsetLeft; y += e.offsetTop; }
  return [x, y];
}

export async function startSky3d(canvas: HTMLCanvasElement, opt: Sky3dOptions): Promise<void> {
  const phone = matchMedia('(max-width: 899px)').matches;
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = NoToneMapping; /* цвета как у сайта: яркие, без «киношного» приглушения */
  renderer.setClearColor(0x000000, 0);

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 10, 8000);
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  room.dispose(); pmrem.dispose();

  const hemi = new HemisphereLight(0xffffff, 0xffffff, 1.2);
  const key = new DirectionalLight(0xffffff, 2);
  scene.add(hemi, key, key.target);

  let W = 1, H = 1, D = 1, dpr = 1;
  /** Точка экрана (px) на глубине z → координаты сцены. */
  const place = (o: Object3D, sx: number, sy: number, z: number): number => {
    const k = (D - z) / D;
    o.position.set((sx - W / 2) * k, (H / 2 - sy) * k, z);
    return k;
  };
  const resize = (): void => {
    W = canvas.clientWidth || innerWidth; H = canvas.clientHeight || innerHeight;
    /* не больше ~4 млн точек: на больших экранах холст чуть мельче, глазом не видно */
    dpr = Math.min(devicePixelRatio || 1, 2, Math.sqrt(4.2e6 / (W * H)));
    renderer.setPixelRatio(dpr); renderer.setSize(W, H, false);
    D = H / 2 / Math.tan((FOV * Math.PI) / 360);
    camera.aspect = W / H; camera.position.set(0, 0, D); camera.updateProjectionMatrix();
  };
  resize();

  /* ---------- солнце ---------- */
  const glow = glowTexture();
  const sunMat = new ShaderMaterial({
    uniforms: { uCore: { value: new Color('#FFFBE6') }, uEdge: { value: new Color('#FFD45C') } },
    vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 uCore; uniform vec3 uEdge; varying vec3 vN;
      void main(){
        float f = clamp(vN.z, 0.0, 1.0);
        float hl = smoothstep(0.85, 0.0, length(vN.xy - vec2(-0.3, 0.34)));
        vec3 c = mix(uEdge, uCore, clamp(pow(f, 2.4) * 0.35 + hl * 0.75, 0.0, 1.0));
        c = mix(c, uEdge * 0.86, pow(1.0 - f, 2.5) * 0.55);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sun = new Group();
  const sunBall = new Mesh(new SphereGeometry(1, 48, 32), sunMat);
  const sunGlow = new Sprite(new SpriteMaterial({ map: glow, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85 }));
  const sunHalo = new Sprite(new SpriteMaterial({ map: glow, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 }));
  sunGlow.scale.setScalar(4.2); sunHalo.scale.setScalar(9);
  sunGlow.renderOrder = sunHalo.renderOrder = -2;
  sun.add(sunHalo, sunGlow, sunBall);
  scene.add(sun);

  /* ---------- звёзды ---------- */
  const starMat = new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, premultipliedAlpha: true,
    uniforms: { uTime: { value: 0 }, uScroll: { value: 0 }, uRange: { value: 1 }, uDpr: { value: 1 }, uOp: { value: 0 }, uPar: { value: new Vector3() } },
    vertexShader: `uniform float uTime, uScroll, uRange, uDpr, uOp; uniform vec3 uPar; attribute vec4 aS; varying float vA; varying float vBig; varying float vTint;
      void main(){
        vec3 p = position;
        vTint = fract(aS.y * 3.7);
        p.y = mod(p.y + uScroll * aS.w * 0.22, uRange) - uRange * 0.5;
        p.xy += uPar.xy * aS.w * 34.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        float tw = 0.62 + 0.38 * sin(uTime * aS.z + aS.y);
        vA = tw * uOp * mix(0.4, 1.0, aS.w);
        vBig = step(5.5, aS.x);
        gl_PointSize = aS.x * uDpr * (0.82 + 0.18 * tw);
      }`,
    fragmentShader: `varying float vA; varying float vBig; varying float vTint;
      void main(){
        vec2 u = gl_PointCoord * 2.0 - 1.0; float d = length(u);
        float core = smoothstep(1.0, 0.0, d); core *= core;
        float spark = max(0.0, 1.0 - (abs(u.x * u.y) * 22.0 + d * 0.95));
        float a = mix(core, max(core * 0.7, spark), vBig) * vA;
        gl_FragColor = vec4(mix(vec3(1.0, 0.96, 0.9), vec3(0.8, 0.84, 1.0), vTint) * a, a);
      }`,
  });
  const stars = new Points(new BufferGeometry(), starMat);
  stars.frustumCulled = false; stars.renderOrder = -5;
  const STAR_Z = -1200;
  const buildStars = (): void => {
    const r = rng(11), n = phone ? 420 : 900, k = (D - STAR_Z) / D, range = H * 1.5 * k;
    const pos = new Float32Array(n * 3), aS = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (r() - 0.5) * W * 1.25 * k; pos[i * 3 + 1] = r() * range; pos[i * 3 + 2] = STAR_Z;
      const big = r() < 0.07;
      aS[i * 4] = big ? 10 + r() * 10 : 1.8 + r() * r() * 3.6; aS[i * 4 + 1] = r() * 6.28; aS[i * 4 + 2] = 0.6 + r() * 2.2; aS[i * 4 + 3] = 0.25 + r() * 0.75;
    }
    stars.geometry.dispose();
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3)); g.setAttribute('aS', new BufferAttribute(aS, 4));
    stars.geometry = g;
    starMat.uniforms.uRange.value = range;
  };
  buildStars();
  scene.add(stars);

  /* падающая звезда: тонкая полоска, раз в несколько секунд ночью */
  const shoot = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({
    transparent: true, depthWrite: false, blending: AdditiveBlending, premultipliedAlpha: true, uniforms: { uOp: { value: 0 } },
    vertexShader: 'varying vec2 vU; void main(){ vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'uniform float uOp; varying vec2 vU; void main(){ float a = pow(vU.x, 2.2) * smoothstep(0.5, 0.0, abs(vU.y - 0.5)) * uOp; gl_FragColor = vec4(vec3(1.0) * a, a); }',
  }));
  shoot.visible = false; shoot.renderOrder = -4;
  scene.add(shoot);
  let shootAt = 3, shootFrom: [number, number] = [0, 0];

  /* ---------- модели ---------- */
  const moon = new Group();
  const moonGlow = new Sprite(new SpriteMaterial({ map: glow, color: 0xcfc4ff, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 }));
  moonGlow.scale.setScalar(5.2); moonGlow.renderOrder = -2;
  moon.add(moonGlow); moon.visible = false;
  scene.add(moon);

  const clouds: Cloud[] = [];
  let cloudMat: MeshStandardMaterial | null = null, moonMat: MeshStandardMaterial | null = null;
  const items: Item[] = [];
  const lib = new Map<string, Object3D>();
  let ready = false;

  const measure = (): void => {
    for (const it of items) {
      const [x, y] = pagePos(it.el), s = it.el.offsetWidth;
      it.x = x + s / 2; it.y = y + it.el.offsetHeight / 2; it.size = s;
    }
  };

  const build = (): void => {
    const cloudA = lib.get('cloud_a'), cloudB = lib.get('cloud_b'), cloudC = lib.get('cloud_c'), moonM = lib.get('moon');
    if (moonM) moon.add(moonM.clone(true));
    const shapes = [cloudA, cloudB, cloudC].filter((o): o is Object3D => !!o);
    const r = rng(5), n = phone ? 6 : 10;
    for (let i = 0; i < n && shapes.length; i++) {
      const depth = (i + 0.5) / n; /* 0 — далеко, 1 — близко */
      const o = shapes[i % shapes.length].clone(true);
      o.rotation.set((r() - 0.5) * 0.2, (r() - 0.5) * 0.9, (r() - 0.5) * 0.12);
      if (r() < 0.5) o.scale.x = -1;
      const g = new Group();
      g.add(o); scene.add(g);
      clouds.push({ o: g, u: (i * 0.618 + r() * 0.2) % 1, v: (i * 0.382 + r() * 0.12) % 1, z: lerp(-900, -160, depth), w: lerp(110, 300, depth) * (phone ? 0.62 : 1) * (0.8 + r() * 0.4), sp: lerp(4, 13, depth) * (r() < 0.5 ? 1 : 0.7), par: lerp(0.05, 0.34, depth), ph: r() * 6.28 });
    }
    document.querySelectorAll<HTMLElement>('[data-o3]').forEach((el, i) => {
      const kind = el.dataset.o3 ?? '', K = KINDS[kind], src = K && lib.get(K.model);
      if (!K || !src) return;
      const model = src.clone(true), pivot = new Group(), tilt = new Group();
      const parts: Record<string, Part> = {};
      model.traverse((o) => { if (o.name) parts[o.name] = { o, p: o.position.clone(), s: o.scale.clone(), rz: o.rotation.z }; });
      tilt.add(model); pivot.add(tilt); pivot.visible = false; scene.add(pivot);
      items.push({ el, kind, pivot, tilt, model, parts, x: 0, y: 0, size: 0, seed: i * 1.7 + 0.4, vis: 0, clapAt: 0 });
    });
    measure();
  };

  /* ---------- состояние кадра ---------- */
  const px = { x: 0, y: 0, tx: 0, ty: 0 };
  if (!opt.reduced && matchMedia('(pointer: fine)').matches) {
    addEventListener('pointermove', (e) => { px.tx = (e.clientX / innerWidth - 0.5) * 2; px.ty = (e.clientY / innerHeight - 0.5) * 2; }, { passive: true });
  }
  /* сколько ещё кадров нарисовать в режиме «меньше движения»: два, потому что время суток приходит кадром позже прокрутки */
  let dirty = 2, rev = -1, lastW = innerWidth, lastH = innerHeight;
  addEventListener('scroll', () => { dirty = 2; }, { passive: true });
  addEventListener('resize', () => {
    dirty = 2;
    /* панель Safari прячется при прокрутке — меняется только высота, холст не трогаем */
    if (innerWidth === lastW && Math.abs(innerHeight - lastH) < 160) return;
    lastW = innerWidth; lastH = innerHeight;
    resize(); buildStars(); measure();
  });

  const cTop = new Color(), cBot = new Color(), cSun = new Color(), cMoon = new Color('#BDB2FF');
  const setRGB = (c: Color, v: RGB): Color => c.setRGB(v[0] / 255, v[1] / 255, v[2] / 255, SRGBColorSpace);

  const update = (t: number, dt: number): void => {
    const n = SKY.night, day = 1 - n, y = scrollY;
    if (SKY.rev !== rev) { rev = SKY.rev; measure(); }
    px.x += (px.tx - px.x) * Math.min(1, dt * 4); px.y += (px.ty - px.y) * Math.min(1, dt * 4);
    camera.position.x = px.x * 16; camera.position.y = -px.y * 10;

    /* свет берёт цвета у неба: днём тёплый от солнца, ночью холодный от луны */
    setRGB(cTop, SKY.top); setRGB(cBot, SKY.bot); setRGB(cSun, SKY.sunC);
    hemi.color.copy(cTop).lerp(WHITE, 0.62 - 0.2 * n);
    hemi.groundColor.copy(cBot).lerp(WHITE, 0.3 - 0.12 * n);
    hemi.intensity = 1.2 - 0.3 * n;
    key.color.copy(cSun).lerp(WHITE, 0.7).lerp(cMoon, n);
    key.intensity = 2.3 - 1.0 * n;
    const bx = lerp(SKY.sun[0], SKY.moon[0], n), by = lerp(SKY.sun[1], SKY.moon[1], n);
    key.position.set((bx - W / 2) * 1.2, (H / 2 - clamp(by, -H, H * 0.8)) * 1.2 + H * 0.2, D * 0.75);
    scene.environmentIntensity = 0.3 - 0.12 * n;

    /* солнце */
    const sr = (phone ? 54 : 82) * (1 + Math.sin(t * 0.8) * 0.012);
    const sk = place(sun, SKY.sun[0], SKY.sun[1], -1000);
    sun.scale.setScalar(sr * sk);
    sun.visible = SKY.sun[1] < H + sr * 5 && n < 0.98;
    (sunMat.uniforms.uEdge.value as Color).copy(cSun);
    sunGlow.material.color.copy(cSun).lerp(WHITE, 0.25); sunHalo.material.color.copy(cSun);
    sunGlow.material.opacity = 0.95 * day; sunHalo.material.opacity = 0.42 * day;

    /* луна */
    const mr = phone ? 36 : 50;
    const mk = place(moon, SKY.moon[0], SKY.moon[1], -700);
    moon.scale.setScalar(mr * mk);
    moon.visible = ready && SKY.moon[1] < H + mr * 4 && SKY.moon[1] > -mr * 4;
    moon.rotation.y = t * 0.05 + 0.4; moon.rotation.z = 0.2;
    moonGlow.material.opacity = 0.12 + 0.5 * n;
    if (moonMat) moonMat.emissiveIntensity = 0.12 + 0.62 * n; /* днём луна бледная, ночью светится */

    /* звёзды */
    stars.visible = n > 0.01;
    starMat.uniforms.uTime.value = t; starMat.uniforms.uScroll.value = y; starMat.uniforms.uDpr.value = dpr; starMat.uniforms.uOp.value = n;
    (starMat.uniforms.uPar.value as Vector3).set(-px.x, px.y, 0);
    if (n > 0.6 && !opt.reduced) {
      if (t > shootAt) { shootAt = t + 5 + ((t * 7.3) % 6); shootFrom = [W * (0.45 + ((t * 3.1) % 0.5)), H * (0.06 + ((t * 1.7) % 0.3))]; shoot.userData.t0 = t; }
      const d = (t - (Number(shoot.userData.t0) || -9)) / 0.95;
      shoot.visible = d >= 0 && d < 1;
      if (shoot.visible) {
        const k = place(shoot, shootFrom[0] - d * W * 0.36, shootFrom[1] + d * W * 0.16, -1100);
        shoot.scale.set(240 * k, 3 * k, 1); shoot.rotation.z = -Math.atan2(0.16, 0.36);
        (shoot.material as ShaderMaterial).uniforms.uOp.value = Math.sin(Math.PI * d) * n;
      }
    } else shoot.visible = false;

    /* облака: плывут сами и идут за прокруткой, ближние быстрее */
    if (cloudMat) { cloudMat.opacity = day; cloudMat.emissiveIntensity = 0.16 + 0.1 * day; }
    const span = W + 640, range = H + 520;
    for (const c of clouds) {
      c.o.visible = day > 0.01;
      if (!c.o.visible) continue;
      const sx = ((c.u * span + t * c.sp) % span) - 320, sy = ((((c.v * range - y * c.par) % range) + range) % range) - 260;
      const k = place(c.o, sx, sy, c.z);
      c.o.scale.setScalar((c.w / 2.1) * k);
      c.o.rotation.z = Math.sin(t * 0.25 + c.ph) * 0.03;
    }

    /* предметы дня: стоят на своих якорях, вырастают при входе на экран, слегка парят и смотрят на курсор */
    for (const it of items) {
      const K = KINDS[it.kind];
      if (!K || it.size < 8) { it.pivot.visible = false; continue; }
      const sy = it.y - y;
      const vis = smooth(clamp((H * 1.06 - sy) / (H * 0.2))) * smooth(clamp((sy + H * 0.1) / (H * 0.2)));
      if (vis > 0.6 && it.vis <= 0.6) it.clapAt = t - 5.55;
      it.vis = vis;
      it.pivot.visible = vis > 0.002;
      if (!it.pivot.visible) continue;
      const far = (sy - H / 2) * 0.1; /* чуть обгоняет страницу: кажется ближе карточек */
      it.pivot.position.set(it.x - W / 2, H / 2 - sy - far + Math.sin(t * 0.9 + it.seed) * it.size * K.bob, 0);
      it.pivot.scale.setScalar((it.size / 1.75) * K.k * (0.5 + 0.5 * vis));
      it.tilt.rotation.set(K.rot[0] + px.y * 0.16, K.rot[1] + px.x * 0.28 + (opt.reduced ? 0 : (1 - vis) * 1.4), K.rot[2] + Math.sin(t * 0.7 + it.seed) * 0.04);
      K.anim?.(it, t);
    }
  };

  /* ---------- цикл ---------- */
  let dead = false, last = performance.now(), time = 0, slow = 0, frames = 0, strikes = 0;
  const stop = (): void => { if (dead) return; dead = true; renderer.dispose(); opt.onFail(); };
  canvas.addEventListener('webglcontextlost', stop);
  const tick = (now: number): void => {
    if (dead) return;
    requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (document.hidden) return;
    if (opt.reduced) { if (dirty <= 0) return; dirty--; } else time += dt;
    update(time, dt);
    renderer.render(scene, camera);
    /* слабое устройство: сначала холст мельче, потом обычное небо без 3D */
    if (opt.force || opt.reduced || !ready) return;
    frames++; if (dt > 0.042) slow++; /* медленнее 24 кадров в секунду; 30 (режим энергосбережения iPhone) — нормально */
    if (frames >= 90) {
      if (slow > 45) {
        strikes++;
        if (strikes === 1) { dpr = Math.max(1, dpr * 0.6); renderer.setPixelRatio(dpr); renderer.setSize(W, H, false); } else stop();
      }
      frames = slow = 0;
    }
  };
  requestAnimationFrame(tick);

  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/models/day.glb`);
  if (dead) return;
  gltf.scene.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    const m = o.material as MeshStandardMaterial;
    m.side = FrontSide;
    if (m.name === 'cloud' && !cloudMat) {
      cloudMat = m; m.transparent = true; m.roughness = 1; m.emissive = new Color('#FFFFFF'); m.emissiveIntensity = 0.25; m.envMapIntensity = 0.5;
    }
    if (m.name === 'moon') { moonMat = m; m.color.multiplyScalar(0.6); m.emissive = new Color('#B8ADFF'); m.roughness = 1; m.envMapIntensity = 0; }
    if (m.name === 'paper' || m.name === 'paper_pink') m.flatShading = true;
  });
  for (const o of [...gltf.scene.children]) { o.position.set(0, 0, 0); lib.set(o.name, o); }
  build();
  ready = true; dirty = 2;
  requestAnimationFrame(() => requestAnimationFrame(() => { if (!dead) opt.onReady(); }));
}
