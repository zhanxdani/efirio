import type { CSSProperties } from "react";
import { SKY, type SkyPhase } from "../lib/sky";

type Deco = { kind: "sun" | "warm-sun" | "moon" | "cloud"; style: CSSProperties };

const top = (px: number) => `calc(env(safe-area-inset-top) + ${px}px)`;

/** Where the sun, the moon and the clouds stand: around the stage on the laptop, around the header on the phone. */
const DECO: Record<"wide" | "narrow", Record<SkyPhase, Deco[]>> = {
  wide: {
    morning: [
      { kind: "sun", style: { left: "23%", bottom: -50, width: 150, height: 150 } },
      { kind: "cloud", style: { left: "26%", top: "12%", width: 170, height: 56 } },
      { kind: "cloud", style: { right: "26%", top: "7%", width: 140, height: 46 } },
      { kind: "cloud", style: { right: "28%", top: "76%", width: 120, height: 40, opacity: 0.85 } },
    ],
    day: [
      { kind: "sun", style: { right: "27%", top: "7%", width: 110, height: 110 } },
      { kind: "cloud", style: { left: "25%", top: "15%", width: 170, height: 56 } },
      { kind: "cloud", style: { right: "25%", top: "70%", width: 140, height: 46 } },
    ],
    evening: [
      { kind: "warm-sun", style: { left: "24%", bottom: "6%", width: 130, height: 130 } },
      { kind: "cloud", style: { right: "27%", top: "12%", width: 150, height: 50, opacity: 0.8 } },
    ],
    night: [{ kind: "moon", style: { right: "28%", top: "9%", width: 64, height: 64 } }],
  },
  narrow: {
    morning: [{ kind: "cloud", style: { right: -24, top: top(118), width: 110, height: 36, opacity: 0.75 } }],
    day: [
      { kind: "sun", style: { right: 30, top: top(108), width: 58, height: 58 } },
      { kind: "cloud", style: { right: -14, top: top(124), width: 90, height: 30, opacity: 0.85 } },
    ],
    evening: [{ kind: "warm-sun", style: { right: 26, top: top(112), width: 80, height: 80 } }],
    night: [{ kind: "moon", style: { right: 28, top: top(106), width: 34, height: 34 } }],
  },
};

// Fixed star field (percent of the screen), so the night sky looks the same on every render.
const STARS = Array.from({ length: 48 }, (_, i) => ({
  left: `${(i * 37.7) % 100}%`,
  top: `${(i * 23.3) % 78}%`,
  opacity: 0.35 + ((i * 7) % 6) / 10,
}));

/** The landing's sky behind the app (decision of 05.12.2026): a gradient for the part of the day and a few still shapes. */
export function Sky({ phase, wide }: { phase: SkyPhase; wide: boolean }) {
  const { top: t, bottom: b } = SKY[phase];
  return (
    <div className="sky" data-sky={phase} aria-hidden="true" style={{ background: `linear-gradient(180deg, ${t}, ${b})` }}>
      {phase === "night" && (
        <>
          <div className="sky-aurora" />
          {STARS.map((s, i) => <i key={i} className="sky-star" style={s} />)}
        </>
      )}
      {DECO[wide ? "wide" : "narrow"][phase].map((d, i) => <i key={i} className={`sky-${d.kind}`} style={d.style} />)}
    </div>
  );
}
