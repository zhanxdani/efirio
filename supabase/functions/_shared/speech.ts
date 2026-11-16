// Speech providers (SPEC §6, §17.3): recognition behind SttProvider, synthesis behind TtsProvider, so another
// vendor can be dropped in. The live ElevenLabs ones are in speech-live.ts; the mocks below never touch the
// network (SERVICES_MODE=mock, SPEC §15).

export interface SttRequest {
  /** WAV, 16 kHz mono from the client (checked by parseWav before this call). */
  audio: Uint8Array;
  /** ISO 639-1 language of the UI. */
  language: string;
  /** Tests only: what the mock "heard" (header x-mock-transcript). Live providers ignore it. */
  testTranscript?: string | null;
  signal?: AbortSignal;
}

export interface SttProvider {
  transcribe(req: SttRequest): Promise<{ text: string }>;
}

export interface TtsRequest {
  text: string;
  voiceId: string;
  language: string;
  signal?: AbortSignal;
}

export interface TtsProvider {
  /** Starts synthesis and returns the audio/mpeg stream as it arrives. */
  stream(req: TtsRequest): Promise<ReadableStream<Uint8Array>>;
}

export class SpeechError extends Error {}

export const DEFAULT_MOCK_TRANSCRIPT = "что у меня в руках";

/** Mock recognition: the transcript comes from the test (or a fixed phrase); "" simulates silence. */
export function createMockStt(): SttProvider {
  return {
    transcribe(req) {
      if (req.testTranscript === "__fail__") return Promise.reject(new SpeechError("mock stt failure"));
      return Promise.resolve({ text: req.testTranscript ?? DEFAULT_MOCK_TRANSCRIPT });
    },
  };
}

/** Silent MPEG-1 Layer III frames (128 kbit/s, 44.1 kHz, mono): a valid mp3 that any decoder plays as silence.
 *  An all-zero side info means no Huffman data, so the frame decodes to zeros. One frame is 26 ms. */
export function silentMp3(frames = 24): Uint8Array {
  const FRAME = 417; // 144 * 128000 / 44100, no padding
  const out = new Uint8Array(FRAME * frames);
  for (let f = 0; f < frames; f++) out.set([0xff, 0xfb, 0x90, 0xc4], f * FRAME);
  return out;
}

/** Mock synthesis: a short silent mp3, a bit longer for longer text (so "speaking" is visible in the UI). */
export function createMockTts(): TtsProvider {
  return {
    stream(req) {
      if (req.text.includes("__tts_fail__")) return Promise.reject(new SpeechError("mock tts failure"));
      const bytes = silentMp3(Math.min(120, 12 + Math.ceil(req.text.length / 3)));
      return Promise.resolve(new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes);
          c.close();
        },
      }));
    },
  };
}
