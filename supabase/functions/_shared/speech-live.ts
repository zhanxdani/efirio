// ElevenLabs (SPEC §6, §10.5). Docs checked 16.11.2026:
// - STT: POST /v1/speech-to-text (multipart: file, model_id, language_code), model scribe_v3 (batch, current;
//   scribe_v1 is deprecated). $0.20 per audio hour on the API.
// - TTS: POST /v1/text-to-speech/{voice_id}/stream?output_format=..., body {text, model_id, language_code},
//   model eleven_flash_v2_5 (~100 ms, Russian supported), $0.04 per 1000 characters.
// enable_logging=false (zero retention) is for enterprise accounts only, so it is not sent.
// TODO(spec): ElevenLabs keeps request logs by default; mention it in /privacy (stage 5).
// Costs money: only imported by the real functions, never by tests.
import { env } from "./env.ts";
import { SpeechError } from "./speech.ts";
import type { SttProvider, TtsProvider } from "./speech.ts";

const API = "https://api.elevenlabs.io/v1";
export const STT_MODEL = "scribe_v3";
export const TTS_MODEL = "eleven_flash_v2_5";
// 22.05 kHz / 32 kbit/s is plenty for speech and the smallest mp3 on the wire (faster first byte on mobile).
export const TTS_FORMAT = "mp3_22050_32";

async function errorText(res: Response): Promise<string> {
  const body = await res.text().catch(() => "");
  // Never echo the request (it may carry the key in other APIs); the status and the vendor message are enough.
  return `${res.status} ${body.slice(0, 300)}`;
}

export function createLiveStt(): SttProvider {
  const key = env("ELEVENLABS_API_KEY");
  return {
    async transcribe(req) {
      const form = new FormData();
      form.set("model_id", STT_MODEL);
      form.set("language_code", req.language);
      form.set("tag_audio_events", "false");
      form.set("timestamps_granularity", "none");
      form.set("file", new Blob([req.audio], { type: "audio/wav" }), "turn.wav");
      let res: Response;
      try {
        res = await fetch(`${API}/speech-to-text`, {
          method: "POST",
          headers: { "xi-api-key": key },
          body: form,
          signal: req.signal,
        });
      } catch (e) {
        throw new SpeechError(`stt network: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!res.ok) throw new SpeechError(`stt ${await errorText(res)}`);
      const data = (await res.json()) as { text?: unknown };
      return { text: typeof data.text === "string" ? data.text : "" };
    },
  };
}

export function createLiveTts(): TtsProvider {
  const key = env("ELEVENLABS_API_KEY");
  return {
    async stream(req) {
      let res: Response;
      try {
        res = await fetch(
          `${API}/text-to-speech/${encodeURIComponent(req.voiceId)}/stream?output_format=${TTS_FORMAT}`,
          {
            method: "POST",
            headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
            body: JSON.stringify({ text: req.text, model_id: TTS_MODEL, language_code: req.language }),
            signal: req.signal,
          },
        );
      } catch (e) {
        throw new SpeechError(`tts network: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!res.ok || !res.body) throw new SpeechError(`tts ${await errorText(res)}`);
      return res.body;
    },
  };
}

/** Reads the key on first use, so functions deploy and text turns keep working before ELEVENLABS_API_KEY is set;
 *  a missing key is then a SpeechError (the client answers with text, F-21), not a crash. */
function lazy<T>(make: () => T): () => T {
  let v: T | null = null;
  return () => {
    if (v) return v;
    try {
      v = make();
    } catch (e) {
      throw new SpeechError(e instanceof Error ? e.message : String(e));
    }
    return v;
  };
}

export function lazyLiveStt(): SttProvider {
  const get = lazy(createLiveStt);
  return { transcribe: async (r) => await get().transcribe(r) };
}

export function lazyLiveTts(): TtsProvider {
  const get = lazy(createLiveTts);
  return { stream: async (r) => await get().stream(r) };
}
