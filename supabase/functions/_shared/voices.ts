// Voices (SPEC §8 app_settings.voices, §17.2): three ElevenLabs voices the owner picks by ear.
import type { Settings } from "./types.ts";

/** The ElevenLabs voice for this profile, or null when the owner has not picked one yet (SPEC §17.2). */
export function voiceIdFor(settings: Settings, voiceKey: string): string | null {
  return settings.voices[voiceKey]?.voice_id ?? settings.voices.v1?.voice_id ?? null;
}
