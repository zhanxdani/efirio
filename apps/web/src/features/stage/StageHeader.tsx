import { Menu } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Avatar } from "../../shared/ui/Avatar";
import { useCamera } from "../camera/camera";
import { MemoryChip } from "../ration/MemoryChip";
import { useVoice } from "../voice/controller";
import { useStage } from "./store";

/** Like stories (§11.4): usually the day's scripts, white when shot; in `shoot` the steps, the current one accent. */
export function StoryBar({ total = 3, done = 0, current = null }: { total?: number; done?: number; current?: number | null }) {
  return (
    <div className="flex gap-1.5 px-4 pt-3" aria-hidden="true" data-testid="story-bar">
      {Array.from({ length: Math.max(1, total) }, (_, i) => (
        <i key={i} className={`h-[3px] flex-1 rounded-full ${i === current ? "bg-accent" : i < done ? "bg-s-ink" : "bg-stage-3"}`} />
      ))}
    </div>
  );
}

export function StageHeader({ name, onSky }: { name: string; onSky: boolean }) {
  const { t } = useTranslation();
  const onBreak = useStage((s) => s.pause !== null);
  const status = useVoice((s) => s.status);
  const cameraOn = useCamera((s) => s.on);
  const paused = onBreak || status === "paused";
  const offline = status === "error";
  const setMenuOpen = useStage((s) => s.setMenuOpen);
  return (
    <>
    <header className={`flex items-center gap-3 px-4 pt-3 pb-2 min-h-[56px] ${onSky ? "on-sky" : ""}`}>
      <Avatar name={name} />
      <div className="min-w-0 flex-1">
        <p className="font-bold leading-5 truncate">{name}</p>
        <p className={`t-small flex items-center gap-1.5 ${onSky ? "opacity-80" : "text-s-ink-2"}`}>
          <i className={`inline-block w-2 h-2 rounded-full ${paused || offline ? "bg-s-mute" : "bg-accent live-dot live-halo"}`} aria-hidden="true" />
          {offline ? t("stage.offline") : paused ? t("stage.paused") : t("stage.live")}
        </p>
      </div>
      {cameraOn && (
        <span className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full t-small font-semibold ${onSky ? "sky-chip" : "bg-stage-2"}`} data-testid="camera-indicator">
          <i className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
          {t("camera.on")}
        </span>
      )}
      {onSky && (
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label={t("nav.menu")}
          className="b3d sky-btn w-11 h-11 rounded-[14px] inline-flex items-center justify-center"
        >
          <Menu size={20} strokeWidth={2} />
        </button>
      )}
    </header>
    {/* phone: the memory chips live under the header (§11.3); on the laptop they are the values of «План дня» */}
    {onSky && (
      <div className="flex gap-2 px-4 pb-3 empty:hidden">
        <MemoryChip />
      </div>
    )}
    </>
  );
}
