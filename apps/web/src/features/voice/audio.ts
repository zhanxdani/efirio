// Audio helpers for the voice session (SPEC §4.4, §9.3): WAV 16 kHz mono for voice-turn, resampling, levels.

export const TARGET_RATE = 16000;

/** 16-bit PCM WAV, mono, from samples in -1..1. */
export function encodeWav(samples: Float32Array, sampleRate = TARGET_RATE): Blob {
  return new Blob([wavBytes(samples, sampleRate)], { type: "audio/wav" });
}

export function wavBytes(samples: Float32Array, sampleRate = TARGET_RATE): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  w(8, "WAVE");
  w(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  w(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

/** Linear resampling (speech only: good enough, no dependency). */
export function resample(input: Float32Array, from: number, to = TARGET_RATE): Float32Array {
  if (from === to) return input;
  const ratio = from / to;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const x = i * ratio;
    const i0 = Math.floor(x);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const f = x - i0;
    out[i] = input[i0]! * (1 - f) + input[i1]! * f;
  }
  return out;
}

export const seconds = (samples: Float32Array, rate = TARGET_RATE) => samples.length / rate;

/** 0..1 loudness from an analyser (RMS of the time-domain signal, scaled for speech). */
export function readLevel(analyser: AnalyserNode, buf: Float32Array<ArrayBuffer>): number {
  analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i]! * buf[i]!;
  const rms = Math.sqrt(sum / buf.length);
  return Math.min(1, rms * 6);
}

/** The microphone with the browser's echo cancellation on: the first guard against hearing our own voice. */
export function openMic(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
}

/** Records raw samples from a stream while held (walkie-talkie mode, F-19). No VAD involved. */
export class HoldRecorder {
  private chunks: Float32Array[] = [];
  private node: ScriptProcessorNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;

  constructor(private readonly ctx: AudioContext, private readonly stream: MediaStream) {}

  start(): void {
    this.chunks = [];
    this.source = this.ctx.createMediaStreamSource(this.stream);
    // ScriptProcessor is deprecated but works in every target browser without a separate worklet file.
    this.node = this.ctx.createScriptProcessor(4096, 1, 1);
    this.node.onaudioprocess = (e) => this.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    this.source.connect(this.node);
    this.node.connect(this.ctx.destination);
  }

  /** Stops and returns the recording at 16 kHz. */
  stop(): Float32Array {
    this.source?.disconnect();
    this.node?.disconnect();
    this.source = null;
    this.node = null;
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(total);
    let at = 0;
    for (const c of this.chunks) {
      all.set(c, at);
      at += c.length;
    }
    this.chunks = [];
    return resample(all, this.ctx.sampleRate);
  }
}
