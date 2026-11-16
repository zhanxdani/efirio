import { Camera, Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatToday } from "../../shared/lib/dates";
import { toggleCamera } from "../camera/useCameraToggle";
import { useCamera } from "../camera/camera";
import { NavList } from "./NavList";
import { useStage } from "./store";

/** «План дня»: the left column of the laptop layout (SPEC §11.2). */
export function PlanPanel({ timezone }: { timezone: string }) {
  const { t } = useTranslation();
  const inFrame = useStage((s) => s.inFrame);
  const setInFrame = useStage((s) => s.setInFrame);
  const cameraOn = useCamera((s) => s.on);
  return (
    <aside className="bg-panel border-r border-line flex flex-col p-5 gap-5 min-h-0 overflow-y-auto" aria-label="efirio">
      <div>
        <p className="font-display font-semibold text-[22px] tracking-[-0.02em]">{t("app.name")}</p>
        <p className="t-small text-ink-3">{formatToday(new Date(), timezone)}</p>
      </div>
      <NavList withValues />
      <div>
        <h2 className="t-small text-ink-2 mb-2">{t("plan.shoot_head", { done: 0, total: 0 })}</h2>
        <p className="t-small text-ink-3">{t("plan.no_scripts")}</p>
      </div>
      <div className="mt-auto flex gap-2">
        <button
          type="button"
          aria-pressed={cameraOn}
          onClick={() => void toggleCamera()}
          className={`flex-1 min-h-[44px] rounded-full border inline-flex items-center justify-center gap-2 ${cameraOn ? "bg-ink text-white border-ink" : "border-line hover:bg-surface"}`}
        >
          <Camera size={18} strokeWidth={1.75} aria-hidden="true" />
          {t("plan.camera")}
        </button>
        <button
          type="button"
          aria-pressed={inFrame}
          onClick={() => setInFrame(!inFrame)}
          className={`flex-1 min-h-[44px] rounded-full border inline-flex items-center justify-center gap-2 ${inFrame ? "bg-ink text-white border-ink" : "border-line hover:bg-surface"}`}
        >
          <Eye size={18} strokeWidth={1.75} aria-hidden="true" />
          {t("plan.in_frame")}
        </button>
      </div>
    </aside>
  );
}
