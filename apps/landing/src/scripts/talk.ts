import { wordStarts } from './guest';

/** Одна фраза Эфи: текст и, если записан голос, файл звука. */
export interface Line { text: string; src?: string }
interface Handlers { word: (i: number) => void; end: () => void }

/** Сколько длится фраза без звука: примерно в темпе живой речи. */
const silentLen = (text: string): number => Math.max(1.4, text.length * 0.068);

/** Голос Эфи: одновременно звучит только одна фраза. Звук включается только по нажатию гостя;
 *  нет файла, звук выключен или браузер его не дал — фраза идёт текстом в том же ритме. */
export const talker = (isMuted: () => boolean) => {
  let audio: HTMLAudioElement | null = null, raf = 0, stopCur: (() => void) | null = null;

  const stop = (): void => {
    cancelAnimationFrame(raf);
    if (audio) { audio.onended = null; audio.pause(); audio = null; }
    const f = stopCur; stopCur = null; f?.();
  };

  const play = (line: Line, h: Handlers): void => {
    stop();
    stopCur = h.end;
    const n = line.text.split(' ').length;
    let last = -1, t0 = performance.now(), snd: HTMLAudioElement | null = null;
    let total = silentLen(line.text), starts = wordStarts(line.text, total);
    const step = (now: number): void => {
      const byAudio = snd && snd === audio;
      const t = byAudio ? (snd as HTMLAudioElement).currentTime : (now - t0) / 1000;
      let i = 0;
      while (i < n - 1 && starts[i + 1] <= t) i++;
      if (i !== last) { last = i; h.word(i); }
      if (!byAudio && t >= total) { stop(); return; }
      raf = requestAnimationFrame(step);
    };
    if (line.src) {
      const a = new Audio(line.src);
      a.muted = isMuted();
      const tune = (): void => { if (Number.isFinite(a.duration) && a.duration > 0) { total = a.duration; starts = wordStarts(line.text, total); } };
      a.onloadedmetadata = tune;
      a.onended = () => { if (audio === a) stop(); };
      audio = a;
      a.play().then(() => { if (audio === a) snd = a; }, () => { if (audio === a) { audio = null; t0 = performance.now(); } });
    }
    raf = requestAnimationFrame(step);
  };

  return { play, stop, mute: (on: boolean): void => { if (audio) audio.muted = on; }, busy: (): boolean => stopCur !== null };
};
