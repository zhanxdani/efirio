import { Lock, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

export type WaveState = "idle" | "listening" | "thinking" | "speaking" | "paused" | "shoot" | "limit" | "error";

const BARS = 11;
// Resting silhouette of the 11 bars (px); `level` (0..1, microphone or playback volume) scales it in stage 1.
const SHAPE = [10, 16, 22, 14, 26, 32, 26, 14, 22, 16, 10];

const SURFACE: Record<WaveState, string> = {
  idle: "bg-stage-2 text-s-ink wave-idle",
  listening: "bg-accent text-on-accent",
  thinking: "bg-stage-2 text-accent wave-thinking",
  speaking: "bg-accent text-on-accent",
  paused: "bg-stage-2 text-s-mute",
  shoot: "bg-stage-2 text-s-ink",
  limit: "bg-stage-2 text-s-ink",
  error: "bg-stage-2 text-s-ink border-2 border-s-danger",
};

/** The voice button (SPEC §11.7): 11 bars and a word for every state, so it reads without colour or motion. */
export function VoiceWave({ state, level = 0, onPress }: { state: WaveState; level?: number; onPress: () => void }) {
  const { t } = useTranslation();
  const flat = state === "paused";
  const live = state === "listening" || state === "speaking";
  const label = t(`voice.${state}`);
  return (
    <button
      type="button"
      onClick={onPress}
      aria-label={`${t("voice.button")}: ${label}`}
      className={`h-14 flex-1 min-w-0 rounded-full inline-flex items-center justify-center gap-3 px-4 ${SURFACE[state]}`}
    >
      {state === "shoot" ? (
        <Square size={20} strokeWidth={1.75} aria-hidden="true" />
      ) : state === "limit" ? (
        <Lock size={20} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <span className="inline-flex items-center gap-[3px] h-8" aria-hidden="true">
          {Array.from({ length: BARS }, (_, i) => {
            const base = SHAPE[i]!;
            const h = flat ? 4 : live ? Math.max(4, Math.round(base * (0.25 + 0.75 * level))) : base;
            return (
              <i
                key={i}
                className="wave-bar"
                style={{ height: h, animationDelay: `${(i * 120) % 900}ms`, transformOrigin: "center" }}
              />
            );
          })}
        </span>
      )}
      <span className="t-small font-medium truncate">{label}</span>
    </button>
  );
}
