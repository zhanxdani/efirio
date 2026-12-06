// Voices (SPEC §8 app_settings.voices, §17.2): three ElevenLabs voices the owner picks by ear.
import type { Settings } from "./types.ts";

/** The ElevenLabs voice for this profile, or null when the owner has not picked one yet (SPEC §17.2). */
export function voiceIdFor(settings: Settings, voiceKey: string): string | null {
  return settings.voices[voiceKey]?.voice_id ?? settings.voices.v1?.voice_id ?? null;
}

export interface VoiceOption {
  key: string;
  label: string;
}

/** The voices a blogger may pick (pocket Efi settings): only those with a voice_id, by key. */
export function voiceOptions(settings: Settings): VoiceOption[] {
  return Object.entries(settings.voices)
    .filter(([, v]) => v?.voice_id)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, v]) => ({ key, label: v.label }));
}

/** «Послушать» in the settings: a short line, 10 an hour. */
export const VOICE_PREVIEWS_PER_HOUR = 10;

export function previewLine(assistantName: string): string {
  return `Привет, я ${assistantName}. Так звучит мой голос.`;
}
