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
import { FrameCheckView } from "./FrameCheckView";
import { runFrameCheck } from "./frameCheck";
import { Mirror } from "./Mirror";
import { PrompterView } from "./PrompterView";
import { useStudio } from "./store";
import { TakeDoneView } from "./TakeDoneView";
import { useStudioLoop } from "./useStudioLoop";

// Microphone changes are queued, so a pause and a start never overlap; each one reads the wanted state when it runs.
// While a queued change runs, the session's own status changes are the studio's doing, not an autopause.
let micQueue: Promise<void> = Promise.resolve();
let changing = 0;
function queueMic(job: () => Promise<unknown>): void {
  micQueue = micQueue.then(async () => {
    changing++;
    try {
      await job();
    } finally {
      changing--;
    }
  }).catch(() => {});
}
function syncMic(): void {
  queueMic(async () => {
    const s = useStudio.getState();
    const want = s.open && s.settings.mic && !s.paused;
    if (want && !session.active) await session.start();
    else if (!want && session.active) await session.pause();
  });
}

/** Opens the studio for the shoot scene's script and gives everything back when it closes. */
function useStudioLifecycle(walkie: boolean): void {
  const walkieRef = useRef(walkie);
  walkieRef.current = walkie;

  useEffect(() => {
    const script = useContent.getState().script;
    if (script) useStudio.getState().openFor(script, Date.now());
    // The prompter needs every phrase: no walkie-talkie in the studio (the profile's choice comes back on exit).
    // Queued: a listening session pauses for the change, and the start below must come after that pause.
    queueMic(() => setWalkie(false));
    // With the camera on the studio opens on «Проверь кадр» and checks at once; no camera — straight to the prompter.
    if (useStudio.getState().settings.camera) {
      void startCamera().then((ok) => {
        const s = useStudio.getState();
        if (!s.open || s.phase !== "check") return;
        if (ok) void runFrameCheck({ settle: true });
        else s.startTake(Date.now());
      });
    }
    syncMic();

    const unStudio = useStudio.subscribe((s, prev) => {
      if (!s.open) return;
      // A new take or screen also brings the microphone back if the session paused by itself meanwhile.
      if (s.paused !== prev.paused || s.settings.mic !== prev.settings.mic || s.phase !== prev.phase || s.take !== prev.take) syncMic();
      if (s.settings.camera !== prev.settings.camera) {
        if (s.settings.camera) void startCamera();
        else stopCamera();
        if (!s.settings.camera && s.phase === "check") s.startTake(Date.now()); // the check needs the camera
      }
    });
    const unCamera = useCamera.subscribe((c, prev) => {
      const s = useStudio.getState();
      if (c.error && !prev.error && s.open && s.phase === "check") s.startTake(Date.now());
    });
    // The session paused by itself (60 s of silence, a hidden tab): the take pauses too, so space goes on.
    const unVoice = useVoice.subscribe((v, prev) => {
      if (changing > 0) return;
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
      unCamera();
      document.removeEventListener("visibilitychange", onVisible);
      useStudio.getState().close();
      syncMic();
      stopCamera();
      const walkieBack = walkieRef.current;
      queueMic(() => setWalkie(walkieBack));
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
      {phase === "prompt" ? <PrompterView /> : phase === "check" ? <FrameCheckView /> : <TakeDoneView />}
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
          onClick={() => {
            useStudio.setState({ phase: "check", paused: false });
            void runFrameCheck({ settle: !useCamera.getState().on });
          }}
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
