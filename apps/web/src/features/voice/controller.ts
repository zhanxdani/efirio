// The live voice session: real microphone, the Silero VAD (loaded lazily, N-5), the speech player and voice-turn.
import { create } from "zustand";
import i18n from "../../i18n";
import { fetchTts, warmUp } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import { captureFrame, stopCamera } from "../camera/camera";
import { runTurn } from "../conversation/turn";
import type { TurnOutcome } from "../conversation/turn";
import { useContent } from "../content/store";
import { useChat } from "../conversation/store";
import { usePocket } from "../pocket/store";
import { useStage } from "../stage/store";
import { useStudio } from "../studio/store";
import { encodeWav, HoldRecorder, openMic, readLevel } from "./audio";
import { SpeechPlayer } from "./player";
import { SAMPLE_RATE, VoiceSession } from "./session";
import type { AudioIo, Vad, VoiceStatus } from "./session";

// @ricky0123/vad-web 0.0.31, docs checked 16.11.2026: options are *Ms (not *Frames); model "v5" must be named
// (the default is "legacy"); the worklet, the model and the onnxruntime wasm are served from /vendor/vad.
export const VAD_ASSETS = "/vendor/vad/";
export const VAD_OPTIONS = {
  model: "v5" as const,
  redemptionMs: 700, // F-15: end of phrase is 700 ms of silence
  positiveSpeechThreshold: 0.5, // stricter than the 0.3 default: fewer false starts from room noise
  negativeSpeechThreshold: 0.35,
  minSpeechMs: 250,
  preSpeechPadMs: 300,
  submitUserSpeechOnPause: false,
};

interface LiveAudio {
  ctx: AudioContext;
  stream: MediaStream;
  mic: AnalyserNode;
}

interface VoiceState {
  status: VoiceStatus;
  walkie: boolean;
  /** The shoot voice limit (20 min a day) is used up: phrases stop going out until the shoot scene opens again. */
  shootLimited: boolean;
  /** Lefiria is on a break (paused for everyone, the month's cap) while the studio is open: the same, and the studio
   *  keeps the microphone so the text still follows the voice. */
  onBreak: boolean;
}

export const useVoice = create<VoiceState>(() => ({ status: "off", walkie: false, shootLimited: false, onBreak: false }));

/** A quiet shoot phrase sends only its last seconds: enough to find it in the script or hear a command. */
export const SHOOT_TAIL_SECONDS = 5;

// A new visit to the shoot scene tries the voice again (the server says if the limit still holds).
useStage.subscribe((s, prev) => {
  if (s.scene === "shoot" && prev.scene !== "shoot") useVoice.setState({ shootLimited: false, onBreak: false });
});

function shootLimitReached(): void {
  if (useVoice.getState().shootLimited) return;
  useVoice.setState({ shootLimited: true });
  // The studio shows it on its own screen; the phone prompter gets a toast.
  if (!useStudio.getState().open) useStage.getState().showToast(i18n.t("toast.shoot_limit"));
}

/** What became of a phrase on the idea screen (pocket Efi §6). */
export type IdeaResult = { id: number; text: string; duplicate: boolean } | { error: "empty" | "ideas_full" | "failed" };

/** The idea screen waits for a phrase: the next one goes to the idea bank, not into a conversation. */
let ideaWaiting: ((r: IdeaResult) => void) | null = null;
/** The walkie-talkie choice to give back when the idea screen lets the microphone go. */
let walkieBeforeIdea: boolean | null = null;

/** Opening and letting go of the idea screen's microphone, one after another (a quick «Написать» → «Сказать голосом»
 *  must not give the walkie-talkie back after the new start). */
let ideaMic: Promise<void> = Promise.resolve();
function queueIdeaMic(job: () => Promise<void>): Promise<void> {
  const next = ideaMic.then(job, job);
  ideaMic = next.catch(() => {});
  return next;
}

function ideaResult(out: TurnOutcome): IdeaResult {
  if (out.idea) return out.idea;
  if (out.error === "empty" || out.error === "ideas_full") return { error: out.error };
  return { error: "failed" };
}

let player: SpeechPlayer | null = null;
let audio: LiveAudio | null = null;
const levelBuf = new Float32Array(512);

const io: AudioIo<LiveAudio> = {
  async open() {
    const ctx = new AudioContext();
    void supabase().auth.getSession().then(({ data }) => warmUp(data.session?.access_token ?? null));
    try {
      await ctx.resume(); // inside the press gesture: unlocks audio on iOS
      const stream = await openMic();
      const mic = ctx.createAnalyser();
      mic.fftSize = 512;
      ctx.createMediaStreamSource(stream).connect(mic);
      audio = { ctx, stream, mic };
      return audio;
    } catch (e) {
      await ctx.close().catch(() => {});
      throw e;
    }
  },
  async close(a) {
    a.stream.getTracks().forEach((t) => t.stop());
    if (audio === a) audio = null;
    await a.ctx.close();
  },
  async createVad(a, ev): Promise<Vad> {
    const { MicVAD } = await import("@ricky0123/vad-web");
    const vad = await MicVAD.new({
      ...VAD_OPTIONS,
      baseAssetPath: VAD_ASSETS,
      onnxWASMBasePath: VAD_ASSETS,
      audioContext: a.ctx,
      // One microphone stream for the whole session: pausing the VAD must not stop it.
      getStream: () => Promise.resolve(a.stream),
      pauseStream: () => Promise.resolve(),
      resumeStream: () => Promise.resolve(a.stream),
      startOnLoad: false,
      onSpeechStart: () => ev.onSpeechStart(),
      onSpeechEnd: (samples) => ev.onSpeechEnd(samples),
      onVADMisfire: () => ev.onMisfire(),
    });
    return { start: () => vad.start(), pause: () => vad.pause(), destroy: () => vad.destroy() };
  },
  createRecorder(a) {
    return new HoldRecorder(a.ctx, a.stream);
  },
  createPlayer(a, hooks) {
    let warned = false;
    player = new SpeechPlayer(a.ctx, async (id, signal) => {
      const { data } = await supabase().auth.getSession();
      return fetchTts(id, data.session?.access_token ?? "", signal);
    }, {
      onSentence: (text) => useChat.getState().setSubtitle(text),
      onSpeaking: () => hooks.onSpeaking(),
      onAudioError: () => {
        if (warned) return;
        warned = true;
        useStage.getState().showToast(i18n.t("toast.voice_unavailable"));
      },
    });
    return player;
  },
};

export const session = new VoiceSession<LiveAudio>({
  io,
  async runTurn(samples, signal, onSay) {
    const idea = ideaWaiting;
    if (idea) return ideaTurn(idea, samples, signal);
    // The teleprompter is open (F-43): only commands, no frame, the model is not called.
    const shoot = useStage.getState().scene === "shoot";
    const frame = shoot ? null : await captureFrame();
    const out = await runTurn({
      audio: encodeWav(samples),
      frame,
      mode: shoot ? "shoot" : "talk",
      scriptId: shoot ? useContent.getState().script?.id ?? null : null,
      signal,
      onSay: (say) => {
        onSay(say);
        return say.id !== null; // the player shows the subtitle when the sentence sounds
      },
    }, i18n.t);
    if (out.shootLimit) shootLimitReached();
    return { limit: out.limit, unauthorized: out.unauthorized };
  },
  // The shoot scene listens quietly: the phone prompter takes commands, the laptop studio also follows the words.
  isQuiet: () => useStage.getState().scene === "shoot",
  // A phone take records its sound from this microphone: a silent minute inside it (b-roll) must not close it.
  holdOpen: () => usePocket.getState().recording,
  async sendQuiet(samples) {
    if (useVoice.getState().shootLimited || useVoice.getState().onBreak) return { limit: false, unauthorized: false };
    const max = SHOOT_TAIL_SECONDS * SAMPLE_RATE;
    const tail = samples.length > max ? samples.subarray(samples.length - max) : samples;
    const studio = useStudio.getState();
    const scriptId = (studio.open ? studio.script?.id : useContent.getState().script?.id) ?? null;
    const follow = studio.open
      ? (() => {
        const mark = studio.phraseMark();
        return {
          pos: studio.wordIndex(),
          onPosition: (w: number) => useStudio.getState().applyPosition(w, mark),
          onCommand: (n: Parameters<typeof studio.command>[0]) => {
            useStudio.getState().command(n, Date.now());
            return true;
          },
        };
      })()
      : {};
    const out = await runTurn({ audio: encodeWav(tail), mode: "shoot", scriptId, ...follow }, i18n.t);
    if (out.shootLimit) shootLimitReached();
    // A break: the phone prompter stops listening (its «Перерыв» shows); the studio stops sending and says why.
    if (out.limit && useStudio.getState().open) {
      useVoice.setState({ onBreak: true });
      return { limit: false, unauthorized: out.unauthorized };
    }
    return { limit: out.limit, unauthorized: out.unauthorized };
  },
  onStatus: (status) => useVoice.setState({ status }),
  onMicError: (e) => {
    // The studio says it in its status line and goes on as a classic prompter (the text moves by itself).
    const studio = useStudio.getState();
    if (studio.open) {
      studio.setSetting("mic", false);
      useStudio.setState({ micBlocked: true });
      return;
    }
    const denied = e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "SecurityError");
    useStage.getState().showToast(i18n.t(denied ? "voice.mic_denied" : "voice.mic_unavailable"));
  },
  // The studio keeps its mirror when the voice pauses; elsewhere the camera goes off with the session (F-26).
  onPause: () => {
    if (!useStudio.getState().open) stopCamera();
  },
  onUnauthorized: () => void supabase().auth.signOut(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
});

/** A phrase on the idea screen: no frame, nothing spoken. Once the idea is in (or cannot be), the microphone closes;
 *  a phrase too short to hear keeps it listening for the idea. */
async function ideaTurn(idea: (r: IdeaResult) => void, samples: Float32Array, signal: AbortSignal) {
  const out = await runTurn({ audio: encodeWav(samples), idea: true, signal }, i18n.t);
  const result = { limit: out.limit, unauthorized: out.unauthorized };
  if (ideaWaiting !== idea || out.unauthorized) return result; // left the screen meanwhile, or signing out
  const r = ideaResult(out);
  if ("error" in r && r.error === "empty" && !out.limit) {
    idea(r);
    return result;
  }
  ideaWaiting = null;
  // A pause cancels the turn, so the session goes straight to «paused»; a used-up limit is the session's to show.
  if (!out.limit) void session.pause();
  idea(r);
  return result;
}

/** The idea screen (pocket Efi §6): the session listens at once, without a word from Efi, in VAD mode (the blogger just
 *  stops talking); the first phrase goes to the idea bank. False when the microphone did not open. */
export async function listenForIdea(onIdea: (r: IdeaResult) => void): Promise<boolean> {
  ideaWaiting = onIdea;
  let ok = false;
  await queueIdeaMic(async () => {
    if (ideaWaiting !== onIdea) return; // the screen was left meanwhile
    walkieBeforeIdea ??= useVoice.getState().walkie;
    await setWalkie(false);
    if (ideaWaiting !== onIdea) return;
    if (session.status === "thinking" || session.status === "speaking") await session.interrupt();
    ok = await session.start();
  });
  if (!ok && ideaWaiting === onIdea) ideaWaiting = null;
  return ok;
}

/** The idea screen lets the microphone go: a session still waiting for the idea pauses; the walkie-talkie choice
 *  comes back. */
export function cancelIdea(): Promise<void> {
  const waiting = ideaWaiting !== null;
  ideaWaiting = null;
  return queueIdeaMic(async () => {
    if (waiting && session.active) await session.pause();
    const back = walkieBeforeIdea;
    walkieBeforeIdea = null;
    if (back !== null) await setWalkie(back);
  });
}

/** The same idea turn, typed («Написать»): no microphone. */
export async function sendIdeaText(text: string, onIdea: (r: IdeaResult) => void): Promise<void> {
  const out = await runTurn({ text, idea: true }, i18n.t);
  if (out.unauthorized) {
    void supabase().auth.signOut();
    return;
  }
  onIdea(ideaResult(out));
}

/** Resolves once the session has taken it (a listening session pauses for the change). */
export function setWalkie(on: boolean): Promise<void> {
  useVoice.setState({ walkie: on });
  return session.setWalkie(on);
}

/** 0..1: the voice of the assistant while it speaks, the microphone otherwise (F-20). */
/** The microphone of the open voice session, or null: the reel recording takes its sound from here, because a second
 *  microphone capture on an iPhone silences the first one (pocket Efi §4). */
export function micStream(): MediaStream | null {
  return audio?.stream ?? null;
}

export function voiceLevel(): number {
  const s = useVoice.getState().status;
  if (s === "speaking" && player?.speaking) return readLevel(player.analyser, levelBuf);
  if ((s === "listening" || s === "recording") && audio) return readLevel(audio.mic, levelBuf);
  return 0;
}

/** 0..1: the microphone alone, for the studio prompter (it moves while the blogger speaks). */
export function micLevel(): number {
  const s = useVoice.getState().status;
  if ((s === "listening" || s === "recording") && audio) return readLevel(audio.mic, levelBuf);
  return 0;
}

/** A background job has finished (§7.5): the assistant says so — aloud while the session listens, else as text. */
export async function announceJob(jobId: number): Promise<void> {
  // While shooting nothing is said aloud (F-43): the news comes as text.
  if (useStage.getState().scene === "shoot") {
    await runTurn({ event: { event: "job_done", job_id: jobId } }, i18n.t);
    return;
  }
  const spoken = await session.speak((signal, onSay) =>
    runTurn({
      event: { event: "job_done", job_id: jobId, voice: true },
      signal,
      onSay: (say) => {
        onSay(say);
        return say.id !== null;
      },
    }, i18n.t).then((out) => ({ limit: out.limit, unauthorized: out.unauthorized }))
  );
  if (!spoken) await runTurn({ event: { event: "job_done", job_id: jobId } }, i18n.t);
}
