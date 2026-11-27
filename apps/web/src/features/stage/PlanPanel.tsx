import { Camera, Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatToday } from "../../shared/lib/dates";
import { toggleCamera } from "../camera/useCameraToggle";
import { useCamera } from "../camera/camera";
import { NavList } from "./NavList";
import { TopicMark } from "../content/ContentScenes";
import { fetchScript, useContent } from "../content/store";
import { useStage } from "./store";

/** «План дня»: the left column of the laptop layout (SPEC §11.2). */
export function PlanPanel({ timezone }: { timezone: string }) {
  const { t } = useTranslation();
  const inFrame = useStage((s) => s.inFrame);
  const setInFrame = useStage((s) => s.setInFrame);
  const cameraOn = useCamera((s) => s.on);
  const today = useContent((s) => s.today);
  const setScene = useStage((s) => s.setScene);
  const rows = today ? [
    ...today.topics.filter((x) => x.script).map((x) => ({ color: x.color, s: x.script! })),
    ...today.extra.map((s) => ({ color: null, s })),
  ] : [];
  return (
    <aside className="bg-panel border-r border-line flex flex-col p-5 gap-5 min-h-0 overflow-y-auto" aria-label="Lefiria">
      <div>
        <p className="font-display font-semibold text-[22px] tracking-[-0.02em]">{t("app.name")}</p>
        <p className="t-small text-ink-3">{formatToday(new Date(), timezone)}</p>
      </div>
      <NavList withValues />
      <div>
        <h2 className="t-small text-ink-2 mb-2">{t("plan.shoot_head", { done: today?.shot ?? 0, total: rows.length })}</h2>
        {rows.length === 0 ? <p className="t-small text-ink-3">{t("plan.no_scripts")}</p> : (
          <ul className="flex flex-col" data-testid="shot-list">
            {rows.map(({ color, s }) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={async () => {
                    const full = await fetchScript(s.id);
                    if (full) {
                      useContent.getState().setScript(full);
                      setScene("script");
                    }
                  }}
                  className="flex items-center gap-3 w-full min-h-[44px] px-1 rounded-[12px] hover:bg-surface text-left"
                >
                  {color ? <TopicMark color={color} onPanel /> : <i className="w-[14px] shrink-0" />}
                  <span className="flex-1 min-w-0 truncate">{s.title}</span>
                  <span className="t-small text-ink-3 tnum">{s.status === "shot" ? t("content.status.shot") : t("content.sec", { sec: s.duration_sec })}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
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
