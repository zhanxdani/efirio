// The rear viewfinder (pocket Efi §7, §8; prototype screens 11–13): the back camera's live video over the whole screen,
// white corners, the «задняя камера» chip and ✕. Marks stand in the middle of their cell of a 3×3 grid. It pauses the
// voice session (a pausing session turns the camera off), opens the back camera and turns it off when it closes.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { startCamera, stopCamera, useCamera } from "../camera/camera";
import { session } from "../voice/controller";

export interface RearPin {
  /** 1–9, left to right, top to bottom. */
  cell: number;
  label: string;
}

/** The middle of a cell of the 3×3 grid, in per cent of the frame. */
export function cellCenter(cell: number): { left: string; top: string } {
  const pct = (n: number) => `${+(((n + 0.5) / 3) * 100).toFixed(3)}%`;
  return { left: pct((cell - 1) % 3), top: pct(Math.floor((cell - 1) / 3)) };
}

const isCell = (c: number) => Number.isInteger(c) && c >= 1 && c <= 9;

export function RearViewfinder({ hint, onClose, children, pins }: {
  hint?: string;
  onClose(): void;
  children?: ReactNode;
  pins?: RearPin[];
}) {
  const { t } = useTranslation();
  const stream = useCamera((s) => s.stream);
  const error = useCamera((s) => s.error);
  const [noCamera, setNoCamera] = useState(false);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (session.active) await session.pause();
      if (!alive) return;
      const ok = await startCamera("environment");
      if (!alive) {
        if (ok) stopCamera(); // closed while the camera was starting
        return;
      }
      if (!ok) setNoCamera(true);
    })();
    return () => {
      alive = false;
      stopCamera();
    };
  }, []);

  const message = noCamera ? t(error === "denied" ? "camera.error.denied" : "camera.error.unavailable") : hint;
  return (
    <div className="rec" data-testid="rear-viewfinder" aria-label={t("rear.title")}>
      <video ref={video} className="rec-feed" autoPlay muted playsInline />
      {!noCamera && <div className="rear-corners" aria-hidden="true"><i /></div>}
      {(pins ?? []).filter((p) => isCell(p.cell)).map((p) => (
        <span key={`${p.cell}-${p.label}`} className="rear-pin" data-testid="rear-pin" data-cell={String(p.cell)} style={cellCenter(p.cell)}>
          {p.label}
        </span>
      ))}
      <div className="rec-top">
        <div className="rec-row">
          <span className="rec-chip">{t("rear.chip")}</span>
          <span className="flex-1" />
          <button type="button" className="rec-x" aria-label={t("recorder.exit")} onClick={onClose}><X size={20} aria-hidden="true" /></button>
        </div>
      </div>
      {message && <p className="rear-hint" role="status">{message}</p>}
      {children}
    </div>
  );
}
