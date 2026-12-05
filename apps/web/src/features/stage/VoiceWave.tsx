import { useEffect, useRef } from "react";
import { Lock, Square } from "lucide-react";
import { useTranslation } from "react-i18next";

export type WaveState = "idle" | "listening" | "thinking" | "speaking" | "paused" | "shoot" | "limit" | "error";

const BARS = 11;
// Resting silhouette of the 11 bars (px); `level` (0..1, microphone or playback volume) scales it.
const SHAPE = [10, 16, 22, 14, 26, 32, 26, 14, 22, 16, 10];

// At rest the button wears the landing's ring; while it listens or speaks it is filled with the accent.
const SURFACE: Record<WaveState, string> = {
  idle: "bg-stage-2 text-s-ink wave-idle wave-ring",
  listening: "bg-accent text-on-accent b3d-accent",
  thinking: "bg-stage-2 text-accent wave-thinking wave-ring",
  speaking: "bg-accent text-on-accent b3d-accent",
  paused: "bg-stage-2 text-s-mute b3d-dark",
  shoot: "bg-stage-2 text-s-ink b3d-dark",
  limit: "bg-stage-2 text-s-ink b3d-dark",
  error: "bg-stage-2 text-s-ink border-2 border-s-danger b3d-dark",
};

const barHeight = (i: number, level: number) => Math.max(4, Math.round(SHAPE[i]! * (0.25 + 0.75 * level)));

interface Props {
  state: WaveState;
  /** Read every animation frame in `listening` and `speaking` (F-20). */
  getLevel?: () => number;
  onPress: () => void;
  /** Walkie-talkie mode (F-19): the phrase is recorded while the wave is held. */
  hold?: { start: () => void; end: () => void };
  /** Extra word, e.g. «держи и говори» in walkie-talkie mode. */
  labelOverride?: string;
}

/** The voice button (SPEC §11.7): 11 bars and a word for every state, so it reads without colour or motion. */
export function VoiceWave({ state, getLevel, onPress, hold, labelOverride }: Props) {
  const { t } = useTranslation();
  const flat = state === "paused";
  const live = state === "listening" || state === "speaking";
  const label = labelOverride ?? t(`voice.${state}`);
  const bars = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    if (!live || !getLevel) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return; // bars stand still (§11.6)
    let raf = 0;
    let smooth = 0;
    const tick = () => {
      const l = getLevel();
      smooth = smooth * 0.6 + l * 0.4;
      bars.current.forEach((el, i) => {
        if (el) el.style.height = `${barHeight(i, Math.min(1, smooth * (0.7 + 0.3 * Math.sin(i * 1.7 + performance.now() / 180) ** 2)))}px`;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [live, getLevel]);

  const holdHandlers = hold
    ? {
        onPointerDown: (e: React.PointerEvent) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
          hold.start();
        },
        onPointerUp: () => hold.end(),
        onPointerCancel: () => hold.end(),
        onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      }
    : {};

  return (
    <button
      type="button"
      data-testid="voice-wave"
      data-state={state}
      onClick={hold ? (e) => e.detail === 0 && onPress() : onPress}
      {...holdHandlers}
      aria-label={`${t("voice.button")}: ${label}`}
      className={`h-14 flex-1 min-w-0 rounded-full inline-flex items-center justify-center gap-2 px-3 min-[360px]:gap-3 min-[360px]:px-4 select-none touch-none ${SURFACE[state]}`}
    >
      {state === "shoot" ? (
        <Square size={20} strokeWidth={1.75} aria-hidden="true" />
      ) : state === "limit" ? (
        <Lock size={20} strokeWidth={1.75} aria-hidden="true" />
      ) : (
        <span className="inline-flex items-center gap-[3px] h-8" aria-hidden="true">
          {Array.from({ length: BARS }, (_, i) => {
            const base = SHAPE[i]!;
            const h = flat ? 4 : live ? barHeight(i, 0) : base;
            return (
              <i
                key={i}
                ref={(el) => {
                  bars.current[i] = el;
                }}
                className="wave-bar"
                style={{ height: h, animationDelay: `${(i * 120) % 900}ms`, transformOrigin: "center" }}
              />
            );
          })}
        </span>
      )}
      <span className="t-small font-semibold truncate">{label}</span>
    </button>
  );
}
