import { Camera, Keyboard } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Toast } from "../../shared/ui/Toast";
import { useChat } from "../conversation/store";
import { SceneView } from "./scenes/SceneView";
import { StageHeader, StoryBar } from "./StageHeader";
import { useStage } from "./store";
import { VoiceWave, type WaveState } from "./VoiceWave";

/** The 9:16 scene card: story bar, header, scene, subtitles and the wave (SPEC §11.1, §11.7). */
export function Stage({ assistantName, variant }: { assistantName: string; variant: "card" | "full" }) {
  const { t } = useTranslation();
  const subtitle = useChat((s) => s.subtitle);
  const busy = useChat((s) => s.busy);
  const pause = useStage((s) => s.pause);
  const inFrame = useStage((s) => s.inFrame);
  const showToast = useStage((s) => s.showToast);
  const setChatOpen = useStage((s) => s.setChatOpen);

  // Stage 0 has no voice: the wave shows `thinking` while the reply comes and `limit` on a break.
  const wave: WaveState = pause ? "limit" : busy ? "thinking" : "idle";
  const phone = variant === "full";

  return (
    <div
      data-testid="stage"
      className={`on-stage relative bg-stage text-s-ink flex flex-col overflow-hidden ${phone ? "h-full w-full" : "stage-card"} ${inFrame ? "in-frame" : ""}`}
    >
      <StoryBar />
      <StageHeader name={assistantName || t("stage.assistant_fallback")} showMenu={phone} />
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none">
        <SceneView />
      </div>

      <button
        type="button"
        onClick={() => phone && setChatOpen(true)}
        className="text-left px-5 pb-3 min-h-[60px] flex items-end"
        aria-label={t("chat.open")}
        tabIndex={phone ? 0 : -1}
      >
        {subtitle ? (
          <p className="subtitle" aria-live="polite"><span>{subtitle}</span></p>
        ) : (
          <p className="t-small text-s-ink-3">{t("chat.subtitle_empty")}</p>
        )}
      </button>

      <div className="flex items-center gap-2 px-4 pb-4" style={{ paddingBottom: "max(16px, env(safe-area-inset-bottom))" }}>
        <button
          type="button"
          aria-label={t("camera.toggle")}
          onClick={() => showToast(t("camera.coming"))}
          className="w-14 h-14 rounded-[12px] bg-stage-2 inline-flex items-center justify-center hover:bg-stage-3 shrink-0"
        >
          <Camera size={22} strokeWidth={1.75} />
        </button>
        <VoiceWave state={wave} onPress={() => showToast(t("voice.coming"))} />
        {phone && (
          <button
            type="button"
            aria-label={t("chat.keyboard")}
            onClick={() => setChatOpen(true)}
            className="w-14 h-14 rounded-[12px] bg-stage-2 inline-flex items-center justify-center hover:bg-stage-3 shrink-0"
          >
            <Keyboard size={22} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <Toast />
    </div>
  );
}
