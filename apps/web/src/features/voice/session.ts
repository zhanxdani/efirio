// The voice session (SPEC §4.4): a state machine over the microphone, the VAD, the walkie-talkie recorder and
// the speech player. Its dependencies are injected, so the rules are tested without audio hardware:
// - F-15: the session listens continuously; the VAD cuts phrases on 700 ms of silence.
// - F-17: while the assistant thinks or speaks the microphone does not listen; a press interrupts.
// - F-18: 60 s without a phrase -> pause; a hidden tab -> pause at once.
// - F-19: walkie-talkie mode records only while the wave or Space is held, no VAD.
// - Laptop studio: in quiet mode a phrase goes out without a turn of its own; the session keeps listening, so the
//   prompter hears every phrase the blogger reads and nothing is said back.
import type { Say } from "./player";

export type VoiceStatus =
  | "off"
  | "starting"
  | "listening"
  | "recording"
  | "thinking"
  | "speaking"
  | "paused"
  | "limit"
  | "error";

export const AUTOPAUSE_MS = 60_000;
/** After our own voice stops, wait this long before the microphone listens again (room echo, F-17). */
export const ECHO_TAIL_MS = 350;
/** A walkie-talkie press shorter than this is a tap, not a phrase. */
export const MIN_HOLD_SECONDS = 0.3;
export const SAMPLE_RATE = 16000;

export interface Vad {
  start(): Promise<void>;
  pause(): Promise<void>;
  destroy(): Promise<void>;
}

export interface VadEvents {
  onSpeechStart(): void;
  onSpeechEnd(audio: Float32Array): void;
  onMisfire(): void;
}

export interface Recorder {
  start(): void;
  stop(): Float32Array;
}

export interface PlayerLike {
  enqueue(say: Say): void;
  drain(): Promise<void>;
  stop(): void;
}

export interface TurnResult {
  limit: boolean;
  unauthorized: boolean;
}

export interface AudioIo<A> {
  /** Opens the microphone and an audio context (in the press gesture, for iOS). Throws on denial. */
  open(): Promise<A>;
  close(a: A): Promise<void>;
  createVad(a: A, ev: VadEvents): Promise<Vad>;
  createRecorder(a: A): Recorder;
  createPlayer(a: A, hooks: { onSpeaking(): void }): PlayerLike;
}

export interface SessionDeps<A> {
  io: AudioIo<A>;
  /** Sends a phrase; every `say` goes to `onSay`. */
  runTurn(audio: Float32Array, signal: AbortSignal, onSay: (s: Say) => void): Promise<TurnResult>;
  onStatus(s: VoiceStatus): void;
  /** No microphone or no permission (F-21): explain and stay in text mode. */
  onMicError(e: unknown): void;
  /** The session paused (F-18, F-26: the camera goes off too). */
  onPause(): void;
  onUnauthorized(): void;
  /** True while the phrase should go out quietly (the prompter is reading along). */
  isQuiet(): boolean;
  /** True while the microphone must stay open through silence: a video take records its sound from it (the phone
   *  recorder). The minute of silence is then counted again instead of pausing. */
  holdOpen?(): boolean;
  /** A quiet phrase: no thinking, no speaking; only `unauthorized` or `limit` in the answer changes the session. */
  sendQuiet(audio: Float32Array): Promise<TurnResult>;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
}

export class VoiceSession<A> {
  status: VoiceStatus = "off";
  walkie = false;
  private audio: A | null = null;
  private vad: Vad | null = null;
  private recorder: Recorder | null = null;
  private player: PlayerLike | null = null;
  private turn: AbortController | null = null;
  private idle: unknown = null;
  private tail: unknown = null;
  private tailDone: (() => void) | null = null;
  private opening: Promise<boolean> | null = null;

  constructor(private readonly deps: SessionDeps<A>) {}

  private set(s: VoiceStatus) {
    this.status = s;
    this.deps.onStatus(s);
  }

  get active(): boolean {
    return !["off", "paused", "limit", "error"].includes(this.status);
  }

  /** Walkie-talkie mode is a setting (F-19); switching it restarts nothing until the next press. */
  async setWalkie(on: boolean): Promise<void> {
    if (this.walkie === on) return;
    this.walkie = on;
    if (this.active) await this.pause();
  }

  /** The wave was pressed (or Space in VAD mode). */
  async press(): Promise<void> {
    switch (this.status) {
      case "off":
      case "paused":
      case "error":
        await this.start();
        return;
      case "listening":
        if (!this.walkie) await this.pause();
        return;
      case "thinking":
      case "speaking":
        await this.interrupt();
        return;
      default:
        return;
    }
  }

  async start(): Promise<boolean> {
    if (this.active && this.status !== "starting") return true;
    this.opening ??= this.open().finally(() => (this.opening = null));
    return this.opening;
  }

  private async open(): Promise<boolean> {
    this.set("starting");
    try {
      this.audio = await this.deps.io.open();
    } catch (e) {
      // No microphone or no permission (F-21): not a network problem, so the wave goes back to idle and the
      // explanation says to type instead.
      this.set("off");
      this.deps.onMicError(e);
      return false;
    }
    if (!this.walkie) {
      try {
        this.vad = await this.deps.io.createVad(this.audio, {
          onSpeechStart: () => this.status === "listening" && this.clearIdle(),
          onSpeechEnd: (a) => this.onSpeechEnd(a),
          onMisfire: () => this.status === "listening" && this.armIdle(),
        });
      } catch (e) {
        await this.release();
        this.set("error");
        this.deps.onMicError(e);
        return false;
      }
    }
    await this.listen();
    return true;
  }

  private async listen(): Promise<void> {
    if (!this.audio) return;
    if (this.vad) await this.vad.start();
    this.set("listening");
    this.armIdle();
  }

  private onSpeechEnd(audio: Float32Array): void {
    // Only a phrase heard while listening counts: never one that overlaps our own speech (F-17).
    if (this.status !== "listening" || this.walkie) return;
    if (this.deps.isQuiet()) {
      this.armIdle();
      void this.deps.sendQuiet(audio).then(
        async (r) => {
          if (!this.active) return;
          if (r.unauthorized) {
            await this.stop();
            this.deps.onUnauthorized();
          } else if (r.limit) {
            // a pause for everyone or the month's cap: listening on would only send phrases the server refuses
            this.clearIdle();
            await this.release();
            this.set("limit");
          }
        },
        () => {}, // the quiet turn reports its own errors
      );
      return;
    }
    void this.send(audio);
  }

  /** Walkie-talkie: the wave or Space went down. */
  async holdStart(): Promise<void> {
    if (!this.walkie) return;
    if (this.status === "thinking" || this.status === "speaking") await this.interrupt();
    if (!this.active) {
      if (!(await this.start())) return;
    }
    if (this.status !== "listening" || !this.audio) return;
    this.clearIdle();
    this.recorder = this.deps.io.createRecorder(this.audio);
    this.recorder.start();
    this.set("recording");
  }

  /** Walkie-talkie: released. */
  async holdEnd(): Promise<void> {
    if (this.status !== "recording" || !this.recorder) return;
    const samples = this.recorder.stop();
    this.recorder = null;
    if (samples.length / SAMPLE_RATE < MIN_HOLD_SECONDS) {
      await this.listen();
      return;
    }
    await this.send(samples);
  }

  private send(samples: Float32Array): Promise<void> {
    return this.turnWith((signal, onSay) => this.deps.runTurn(samples, signal, onSay));
  }

  /** Something to say without a phrase from the blogger (a background job is ready, §7.5). Only while listening,
   *  so it never talks over the blogger or over itself; false when it did not run (the caller shows it as text). */
  async speak(run: (signal: AbortSignal, onSay: (s: Say) => void) => Promise<TurnResult>): Promise<boolean> {
    if (this.status !== "listening" || this.walkie || !this.audio) return false;
    await this.turnWith(run);
    return true;
  }

  private async turnWith(run: (signal: AbortSignal, onSay: (s: Say) => void) => Promise<TurnResult>): Promise<void> {
    if (!this.audio) return;
    this.clearIdle();
    this.set("thinking");
    await this.vad?.pause();
    const ctrl = new AbortController();
    this.turn = ctrl;
    const player = this.deps.io.createPlayer(this.audio, {
      onSpeaking: () => {
        if (this.turn === ctrl) this.set("speaking");
      },
    });
    this.player = player;
    let result: TurnResult = { limit: false, unauthorized: false };
    try {
      result = await run(ctrl.signal, (s) => player.enqueue(s));
    } catch {
      // the turn already reported it in the chat
    }
    if (this.turn !== ctrl) return; // interrupted or paused meanwhile
    await player.drain();
    if (this.turn !== ctrl) return;
    this.turn = null;
    this.player = null;
    if (result.unauthorized) {
      await this.stop();
      this.deps.onUnauthorized();
      return;
    }
    if (result.limit) {
      await this.release();
      this.set("limit");
      return;
    }
    // Our voice has stopped; let the room go quiet before the microphone listens again.
    await new Promise<void>((r) => {
      this.tailDone = r;
      this.tail = this.deps.setTimer(r, ECHO_TAIL_MS);
    });
    this.tail = null;
    this.tailDone = null;
    if (this.turn !== null || (this.status !== "thinking" && this.status !== "speaking")) return;
    await this.listen();
  }

  /** Barge-in (F-17): the voice stops, the microphone listens again. */
  async interrupt(): Promise<void> {
    this.cancelTurn();
    await this.listen();
  }

  /** Esc, the wave in listening, 60 s of silence or a hidden tab (F-18). */
  async pause(): Promise<void> {
    if (!this.active && this.status !== "starting") return;
    this.cancelTurn();
    this.clearIdle();
    await this.release();
    this.set("paused");
    this.deps.onPause();
  }

  /** Signing out or leaving the page: everything off. */
  async stop(): Promise<void> {
    this.cancelTurn();
    this.clearIdle();
    await this.release();
    this.set("off");
  }

  private cancelTurn() {
    this.turn?.abort();
    this.turn = null;
    this.player?.stop();
    this.player = null;
    if (this.tail !== null) this.deps.clearTimer(this.tail);
    this.tail = null;
    const done = this.tailDone;
    this.tailDone = null;
    done?.(); // the waiting send() wakes up, sees the turn is gone and returns
    if (this.recorder) {
      this.recorder.stop();
      this.recorder = null;
    }
  }

  private async release() {
    const vad = this.vad;
    const audio = this.audio;
    this.vad = null;
    this.audio = null;
    await vad?.destroy().catch(() => {});
    if (audio) await this.deps.io.close(audio).catch(() => {});
  }

  private armIdle() {
    this.clearIdle();
    this.idle = this.deps.setTimer(() => {
      if (this.deps.holdOpen?.()) this.armIdle();
      else void this.pause();
    }, AUTOPAUSE_MS);
  }

  private clearIdle() {
    if (this.idle !== null) this.deps.clearTimer(this.idle);
    this.idle = null;
  }
}
