// The laptop studio (design §1–§3): the shoot scene on a laptop, full screen. The prompter stands at the phone's
// side, the mirror at the other; the voice session runs quietly (mode shoot) and Efi says nothing during a take.
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Logo } from "../../shared/ui/Logo";
import { startCamera, stopCamera, useCamera } from "../camera/camera";
import { useContent } from "../content/store";
import { useStage } from "../stage/store";
import { session, setWalkie, useVoice } from "../voice/controller";
import { Mirror } from "./Mirror";
import { PrompterView } from "./PrompterView";
import { useStudio } from "./store";
import { useStudioLoop } from "./useStudioLoop";

// Microphone changes are queued, so a pause and a start never overlap; each one reads the wanted state when it runs.
let micQueue: Promise<void> = Promise.resolve();
function syncMic(): void {
  micQueue = micQueue.then(async () => {
    const s = useStudio.getState();
    const want = s.open && s.settings.mic && !s.paused;
    if (want && !session.active) await session.start();
    else if (!want && session.active) await session.pause();
  }).catch(() => {});
}

/** Opens the studio for the shoot scene's script and gives everything back when it closes. */
function useStudioLifecycle(walkie: boolean): void {
  const walkieRef = useRef(walkie);
  walkieRef.current = walkie;

  useEffect(() => {
    const script = useContent.getState().script;
    if (script) useStudio.getState().openFor(script, Date.now());
    // The prompter needs every phrase: no walkie-talkie in the studio (the profile's choice comes back on exit).
    setWalkie(false);
    if (useStudio.getState().settings.camera) void startCamera();
    syncMic();

    const unStudio = useStudio.subscribe((s, prev) => {
      if (!s.open) return;
      if (s.paused !== prev.paused || s.settings.mic !== prev.settings.mic) syncMic();
      if (s.settings.camera !== prev.settings.camera) {
        if (s.settings.camera) void startCamera();
        else stopCamera();
      }
    });
    // The session paused by itself (60 s of silence, a hidden tab): the take pauses too, so space goes on.
    const unVoice = useVoice.subscribe((v, prev) => {
      const s = useStudio.getState();
      if (v.status === "paused" && prev.status !== "paused" && s.open && s.phase === "prompt" && !s.paused && s.settings.mic && !s.micBlocked) {
        useStudio.setState({ paused: true });
      }
    });

    // The screen stays on while the studio is open (Wake Lock, where the browser has it); a hidden tab loses it.
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const takeLock = () => {
      void navigator.wakeLock?.request("screen").then((l) => {
        if (gone) void l.release().catch(() => {});
        else lock = l;
      }).catch(() => {});
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") takeLock();
    };
    takeLock();
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      gone = true;
      unStudio();
      unVoice();
      document.removeEventListener("visibilitychange", onVisible);
      useStudio.getState().close();
      syncMic();
      stopCamera();
      setWalkie(walkieRef.current);
      void lock?.release().catch(() => {});
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    };
  }, []);
}

function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" className="studio-toggle" aria-pressed={on} onClick={onClick}>{children}</button>;
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="studio-icon" aria-label={label} title={label} onClick={onClick}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
    </button>
  );
}

/** Until «Проверь кадр» and «Дубль снят» get their own screens: the least that lets a take start and go again. */
function PhaseCard() {
  const { t } = useTranslation();
  const phase = useStudio((s) => s.phase);
  const result = useStudio((s) => s.result);
  if (phase === "done" && result) {
    const sec = Math.floor(result.totalMs / 1000);
    return (
      <div className="studio-card studio-card-center">
        <p className="t-title">{t("studio.done.title", { n: result.take, time: `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` })}</p>
        <button type="button" className="studio-toggle" onClick={() => useStudio.getState().againTake(Date.now())}>{t("studio.done.again")}</button>
      </div>
    );
  }
  return (
    <div className="studio-card studio-card-center">
      <button type="button" className="studio-toggle" onClick={() => useStudio.getState().startTake(Date.now())}>{t("studio.start_take")}</button>
    </div>
  );
}

export function StudioScreen({ walkie }: { walkie: boolean }) {
  const { t } = useTranslation();
  useStudioLifecycle(walkie);
  useStudioLoop();
  const settings = useStudio((s) => s.settings);
  const phase = useStudio((s) => s.phase);
  const today = useContent((s) => s.today);
  const camError = useCamera((s) => s.error);
  const set = useStudio((s) => s.setSetting);

  // «Снимаем сегодня» counts as in «План дня»: the scripts of the topics and the extra ones.
  const total = today ? today.topics.filter((x) => x.script).length + today.extra.length : 0;
  const right = settings.phoneSide === "right";
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  const prompter = (
    <section className="studio-main" data-testid="prompter" aria-label={t("studio.steps")}>
      {phase === "prompt" ? <PrompterView /> : <PhaseCard />}
    </section>
  );
  const mirror = <Mirror />;

  return (
    <div data-testid="studio" className={`studio ${right ? "phone-right" : "phone-left"} ${settings.glow ? "studio-glow" : ""}`}>
      <header className="studio-top">
        <Logo className="studio-logo text-[22px]" />
        <span className="studio-title">{t("studio.title", { done: today?.shot ?? 0, total })}</span>
        <Toggle on={settings.zones} onClick={() => set("zones", !settings.zones)}>{t("studio.zones")}</Toggle>
        <Toggle on={settings.glow} onClick={() => set("glow", !settings.glow)}>{t("studio.glow")}</Toggle>
        <button type="button" className="studio-toggle" onClick={() => set("phoneSide", right ? "left" : "right")}>
          {t(right ? "studio.phone_right" : "studio.phone_left")}
        </button>
        <Toggle on={settings.camera} onClick={() => set("camera", !settings.camera)}>{t("studio.camera")}</Toggle>
        <Toggle on={settings.mic} onClick={() => { useStudio.setState({ micBlocked: false }); set("mic", !settings.mic); }}>{t("studio.mic")}</Toggle>
        <button
          type="button"
          className="studio-toggle studio-check"
          disabled={!settings.camera || camError !== null || phase === "check"}
          onClick={() => useStudio.setState({ phase: "check", paused: false })}
        >
          {t("studio.check")}
        </button>
        <IconButton label={t("studio.fullscreen")} onClick={fullscreen}>
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        </IconButton>
        <IconButton label={t("studio.exit")} onClick={() => useStage.getState().setScene("today")}>
          <path d="M6 6l12 12M18 6L6 18" />
        </IconButton>
      </header>
      <div className="studio-body">
        {right ? <>{mirror}{prompter}</> : <>{prompter}{mirror}</>}
      </div>
    </div>
  );
}
