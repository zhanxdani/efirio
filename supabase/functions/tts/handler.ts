// POST {id} -> audio/mpeg (SPEC §9.4). Speaks only what voice-turn queued for this user in tts_queue, so the
// endpoint is not a free synthesizer for arbitrary text. The row is taken once; older than 2 minutes -> expired.
import { corsHeaders, fail, preflight } from "../_shared/cors.ts";
import { decideLimits } from "../_shared/limits.ts";
import { SpeechError } from "../_shared/speech.ts";
import type { TtsProvider } from "../_shared/speech.ts";
import type { Store } from "../_shared/store.ts";
import { ttsCostUsd } from "../_shared/usage.ts";
import { voiceIdFor } from "../_shared/voices.ts";

export const TTS_TIMEOUT_MS = 15_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface TtsDeps {
  store: Store;
  tts: TtsProvider;
  authenticate: (req: Request) => Promise<string | null>;
  now: () => Date;
}

export async function handleTts(req: Request, deps: TtsDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);

  // The body is read while the JWT is checked.
  const bodyP = req.json().then((b) => b as Record<string, unknown>, () => null);
  const [userId, body] = await Promise.all([deps.authenticate(req), bodyP]);
  // Warm-up (sent when the wave is pressed): boots the function before the first sentence needs it.
  if (body?.warm === true) return new Response(null, { status: 204, headers: corsHeaders() });
  if (!userId) return fail("unauthorized", "sign in first", 401);
  if (!body) return fail("bad_request", "malformed body");
  const id = body.id;
  if (typeof id !== "string" || !UUID.test(id)) return fail("bad_request", "id must be a uuid");

  // Everything else in one round trip (SPEC N-1). The row is taken (deleted) whatever happens next: the same id
  // never speaks twice, even on errors.
  const [profile, row, settings, spent] = await Promise.all([
    deps.store.getProfileById(userId),
    deps.store.takeTts(id, userId),
    deps.store.getSettings(),
    deps.store.monthSpendUsd(),
  ]);
  if (!profile) return fail("no_profile", "profile not found", 403);
  if (profile.status === "blocked") return fail("blocked", "access is closed", 403);
  if (!row) return fail("not_found", "nothing queued under this id", 404);
  if (new Date(row.expires_at) <= deps.now()) return fail("expired", "queued speech is older than 2 minutes", 410);

  // The answer was allowed when it was queued; the cap and the pause still win (SPEC §10.4). The user's own
  // voice limit is not re-checked here: the sentences of an allowed answer are spoken to the end.
  const limit = decideLimits(settings, spent, "paid", 0, deps.now());
  if (!limit.ok) return fail(limit.code, "paid calls are stopped", 429);

  const voiceId = voiceIdFor(settings, row.voice_key);
  if (!voiceId) return fail("no_voice", "no voice is configured", 503);

  let audio: ReadableStream<Uint8Array>;
  try {
    audio = await deps.tts.stream({ text: row.text, voiceId, language: "ru", signal: AbortSignal.timeout(TTS_TIMEOUT_MS) });
  } catch (e) {
    if (!(e instanceof SpeechError) && !(e instanceof DOMException)) throw e;
    console.error("tts", e instanceof Error ? e.message : e);
    return fail("tts_failed", "speech synthesis failed", 502);
  }
  // Billed by characters requested (SPEC §10.5); also counted toward the voice limit as chars / 15 (§10.4).
  // TODO(spec): counted when synthesis starts, even if the client interrupts (barge-in): ElevenLabs bills it too.
  const chars = row.text.length;
  // Recorded while the audio streams (the first byte does not wait for the insert); a failed insert is logged.
  void deps.store.addUsage({ user_id: userId, kind: "tts", units: { chars }, cost_usd: ttsCostUsd(settings.prices, chars) })
    .catch((e) => console.error("tts usage", e instanceof Error ? e.message : e));

  return new Response(audio, {
    headers: { ...corsHeaders(), "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
  });
}
