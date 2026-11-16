// Speech playback (SPEC §7.1, F-16, F-17): every `say` with an id is fetched from `tts` as soon as it arrives
// (in parallel), but played strictly in order. Stop cuts the current sentence and drops the rest.

export interface Say {
  id: string | null;
  seq: number;
  text: string;
}

export interface PlayerHooks {
  /** A sentence starts sounding (or, without audio, is shown): the subtitle follows the voice. */
  onSentence: (text: string) => void;
  /** First audible sentence of the answer: the wave turns to `speaking`. */
  onSpeaking: () => void;
  /** A sentence could not be fetched or decoded: the answer stays text (F-21). */
  onAudioError: () => void;
}

export type FetchAudio = (id: string, signal: AbortSignal) => Promise<ArrayBuffer>;

interface Item {
  say: Say;
  audio: Promise<ArrayBuffer> | null;
}

export class SpeechPlayer {
  private items: Item[] = [];
  private next = 0;
  private ended = false;
  private stopped = false;
  private wake: (() => void) | null = null;
  private done: Promise<void> | null = null;
  private source: AudioBufferSourceNode | null = null;
  private finishPlay: (() => void) | null = null;
  private abort = new AbortController();
  private spoke = false;
  readonly analyser: AnalyserNode;

  constructor(private readonly ctx: AudioContext, private readonly fetchAudio: FetchAudio, private readonly hooks: PlayerHooks) {
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.analyser.connect(ctx.destination);
  }

  enqueue(say: Say): void {
    if (this.stopped) return;
    const audio = say.id ? this.fetchAudio(say.id, this.abort.signal) : null;
    audio?.catch(() => {}); // handled when its turn comes
    this.items.push({ say, audio });
    this.items.sort((a, b) => a.say.seq - b.say.seq);
    this.done ??= this.loop();
    this.wake?.();
  }

  /** No more sentences will come for this answer. */
  end(): void {
    this.ended = true;
    this.wake?.();
  }

  /** Resolves when everything queued has been played (after end()), or at once after stop(). */
  drain(): Promise<void> {
    this.end();
    return this.done ?? Promise.resolve();
  }

  /** Barge-in (F-17): the voice stops now, queued sentences are dropped, pending fetches cancelled. */
  stop(): void {
    this.stopped = true;
    this.analyser.disconnect();
    this.abort.abort();
    try {
      this.source?.stop();
    } catch {
      // already stopped
    }
    this.finishPlay?.();
    this.wake?.();
  }

  get speaking(): boolean {
    return this.source !== null;
  }

  private async loop(): Promise<void> {
    for (;;) {
      if (this.stopped) return;
      if (this.next < this.items.length) {
        const item = this.items[this.next++]!;
        if (!item.audio) {
          this.hooks.onSentence(item.say.text);
          continue;
        }
        let buffer: AudioBuffer;
        try {
          buffer = await this.ctx.decodeAudioData(await item.audio);
        } catch {
          if (this.stopped) return;
          this.hooks.onAudioError();
          this.hooks.onSentence(item.say.text);
          continue;
        }
        if (this.stopped) return;
        if (!this.spoke) {
          this.spoke = true;
          this.hooks.onSpeaking();
        }
        this.hooks.onSentence(item.say.text);
        await this.play(buffer);
      } else if (this.ended) {
        this.analyser.disconnect();
        return;
      } else {
        await new Promise<void>((r) => (this.wake = r));
        this.wake = null;
      }
    }
  }

  private play(buffer: AudioBuffer): Promise<void> {
    return new Promise((resolve) => {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.analyser);
      this.source = src;
      this.finishPlay = () => {
        this.source = null;
        this.finishPlay = null;
        resolve();
      };
      src.onended = () => this.finishPlay?.();
      src.start();
    });
  }
}
