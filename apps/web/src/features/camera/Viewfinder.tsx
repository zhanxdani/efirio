import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { startCamera, stopCamera, useCamera } from "./camera";
import { trackHand, type Point } from "./hands";

/** White corners and the rule of thirds (SPEC §11.7). No face mesh: we never draw one. */
function Frame() {
  const c = (x: number, y: number, sx: number, sy: number) => `M${x} ${y + sy * 26}V${y}H${x + sx * 26}`;
  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 300 420" preserveAspectRatio="none" aria-hidden="true">
      <g stroke="rgba(255,255,255,.14)" strokeWidth="1" vectorEffect="non-scaling-stroke">
        <path d="M100 0V420M200 0V420M0 140H300M0 280H300" vectorEffect="non-scaling-stroke" />
      </g>
      <g fill="none" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round">
        {[c(24, 54, 1, 1), c(276, 54, -1, 1), c(24, 396, 1, -1), c(276, 396, -1, -1)].map((d) => (
          <path key={d} d={d} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
    </svg>
  );
}

/** The object label (F-25): at the hand if one is found, else in the corner. No confidence percent. */
function ObjectTag({ label, at }: { label: string; at: Point | null }) {
  const style = at
    ? { left: `${Math.min(80, Math.max(4, at.x * 100))}%`, top: `${Math.min(88, Math.max(8, at.y * 100))}%`, transform: "translate(-50%, -150%)" }
    : { left: "14px", bottom: "16px" };
  return (
    <span
      data-testid="object-tag"
      data-anchor={at ? "hand" : "corner"}
      className="absolute z-10 bg-accent text-on-accent rounded-full px-3 py-[5px] text-[14px] leading-[18px] font-semibold whitespace-nowrap scene-in"
      style={style}
    >
      {label}
    </span>
  );
}

/** Scene `camera`: the whole card is the viewfinder (F-23). */
export function Viewfinder() {
  const { t } = useTranslation();
  const on = useCamera((s) => s.on);
  const starting = useCamera((s) => s.starting);
  const error = useCamera((s) => s.error);
  const stream = useCamera((s) => s.stream);
  const tag = useCamera((s) => s.tag);
  const video = useRef<HTMLVideoElement>(null);
  const [hand, setHand] = useState<Point | null>(null);

  useEffect(() => {
    const v = video.current;
    if (!v || !stream) return;
    v.srcObject = stream;
    void v.play().catch(() => {});
    // The hand is only looked for while a label is on screen: no work, no battery otherwise.
    if (!tag) return;
    let lastSet = 0;
    const stop = trackHand(v, (p) => {
      const now = performance.now();
      if (now - lastSet < 66) return; // ~15 updates per second are enough for a label
      lastSet = now;
      setHand(p);
    });
    return () => {
      stop();
      setHand(null);
    };
  }, [stream, tag]);

  return (
    <section className="px-5 pt-2 pb-4 h-full flex flex-col scene-in" aria-label={t("scene.camera.title")}>
      <div className="relative flex-1 min-h-[320px] rounded-[16px] bg-black overflow-hidden" data-testid="viewfinder">
        {on ? (
          <>
            <video ref={video} muted playsInline className="absolute inset-0 w-full h-full object-cover -scale-x-100" aria-hidden="true" />
            <Frame />
            <p className="absolute left-[14px] top-3 z-10 inline-flex items-center gap-2 t-small">
              <i className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
              {t("camera.on")}
            </p>
            <button
              type="button"
              onClick={stopCamera}
              className="absolute right-2.5 top-2 z-10 h-8 px-3 rounded-full bg-white/15 t-small hover:bg-white/25"
            >
              {t("camera.off")}
            </button>
            {tag && <ObjectTag key={tag.key} label={tag.label} at={hand} />}
          </>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 text-center p-6 text-s-ink-2">
            <p>{error ? t(`camera.error.${error}`) : t("scene.camera.empty")}</p>
            <Button onClick={() => void startCamera()} disabled={starting}>{t("scene.camera.enable")}</Button>
          </div>
        )}
      </div>
    </section>
  );
}
