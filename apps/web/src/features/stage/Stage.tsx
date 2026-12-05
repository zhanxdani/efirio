import { Camera, CameraOff, Keyboard } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Toast } from "../../shared/ui/Toast";
import { toggleCamera } from "../camera/useCameraToggle";
import { useCamera } from "../camera/camera";
import { useChat } from "../conversation/store";
import { session, useVoice, voiceLevel } from "../voice/controller";
import { stepsOf, useContent } from "../content/store";
import type { VoiceStatus } from "../voice/session";
import { SceneView } from "./scenes/SceneView";
import { StageHeader, StoryBar } from "./StageHeader";
import { useStage } from "./store";
import { VoiceWave, type WaveState } from "./VoiceWave";

/** The 9:16 scene card: story bar, header, scene, subtitles and the wave (SPEC §11.1, §11.7). */
export function Stage({ assistantName, userName = "", variant }: { assistantName: string; userName?: string; variant: "card" | "full" }) {
  const { t } = useTranslation();
  const subtitle = useChat((s) => s.subtitle);
  const busy = useChat((s) => s.busy);
  const pause = useStage((s) => s.pause);
  const inFrame = useStage((s) => s.inFrame);
  const setChatOpen = useStage((s) => s.setChatOpen);
  const status = useVoice((s) => s.status);
  const walkie = useVoice((s) => s.walkie);
  const cameraOn = useCamera((s) => s.on);

  const scene = useStage((s) => s.scene);
  const today = useContent((s) => s.today);
  const script = useContent((s) => s.script);
  const step = useContent((s) => s.step);
  const shooting = scene === "shoot" && !!script;
  const wave = waveState(status, !!pause, busy, shooting);
  const phone = variant === "full";

  const name = assistantName || t("stage.assistant_fallback");
  const card = (
    <div
      data-testid={phone ? undefined : "stage"}
      className={`on-stage relative bg-stage text-s-ink flex flex-col overflow-hidden ${phone ? "flex-1 min-h-0 rounded-t-[30px]" : "stage-card"} ${inFrame ? "in-frame" : ""}`}
    >
      {shooting
        ? <StoryBar total={stepsOf(script!).length} done={step} current={step} />
        : <StoryBar total={today?.total || 3} done={today?.shot ?? 0} />}
      {!phone && <StageHeader name={name} onSky={false} />}
      <div className="flex-1 min-h-0 overflow-y-auto scrollbar-none">
        <SceneView userName={userName} />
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
          aria-label={t(cameraOn ? "camera.off" : "camera.toggle")}
          aria-pressed={cameraOn}
          data-testid="camera-button"
          onClick={() => void toggleCamera()}
          className="b3d relative w-14 h-14 rounded-[16px] bg-stage-2 inline-flex items-center justify-center hover:bg-stage-3 shrink-0"
        >
          {cameraOn ? <CameraOff size={22} strokeWidth={1.75} /> : <Camera size={22} strokeWidth={1.75} />}
          {cameraOn && <i className="absolute top-2 right-2 w-2 h-2 rounded-full bg-accent" aria-hidden="true" />}
        </button>
        <VoiceWave
          state={wave}
          getLevel={voiceLevel}
          onPress={() => void session.press()}
          hold={walkie ? { start: () => void session.holdStart(), end: () => void session.holdEnd() } : undefined}
          labelOverride={walkie && (wave === "idle" || (wave === "listening" && status !== "recording")) ? t("voice.hold") : undefined}
        />
        {phone && (
          <button
            type="button"
            aria-label={t("chat.keyboard")}
            onClick={() => setChatOpen(true)}
            className="b3d w-14 h-14 rounded-[16px] bg-stage-2 inline-flex items-center justify-center hover:bg-stage-3 shrink-0"
          >
            <Keyboard size={22} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <Toast />
    </div>
  );
  if (!phone) return card;
  // Phone (decision of 05.12.2026): the header and the memory chips stand on the sky, the dark stage below them.
  return (
    <div data-testid="stage" className="h-full w-full flex flex-col">
      <StageHeader name={name} onSky />
      {card}
    </div>
  );
}

/** Wave state from the voice session (F-20); a break («Перерыв») shows `limit`; a typed turn shows `thinking`. */
export function waveState(status: VoiceStatus, onBreak: boolean, busy: boolean, shooting = false): WaveState {
  if (onBreak || status === "limit") return "limit";
  // F-43: while the teleprompter is open the assistant is silent; the wave says so.
  if (shooting && (status === "listening" || status === "recording" || status === "thinking")) return "shoot";
  switch (status) {
    case "listening":
    case "recording":
      return "listening";
    case "starting":
    case "thinking":
      return "thinking";
    case "speaking":
      return "speaking";
    case "paused":
      return busy ? "thinking" : "paused";
    case "error":
      return "error";
    default:
      return busy ? "thinking" : "idle";
  }
}
