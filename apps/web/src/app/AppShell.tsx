import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../features/auth/AuthProvider";
import { useProfile } from "../features/auth/useProfile";
import { ConversationPanel } from "../features/conversation/ConversationPanel";
import { useHistory } from "../features/conversation/useHistory";
import { useRationSync } from "../features/ration/useRationSync";
import { useContentSync } from "../features/content/useContentSync";
import { useResearchSync } from "../features/research/useResearchSync";
import { usePocketLifecycle } from "../features/pocket/usePocketLifecycle";
import { useContent } from "../features/content/store";
import { useChat } from "../features/conversation/store";
import { MenuSheet } from "../features/stage/MenuSheet";
import { PlanPanel } from "../features/stage/PlanPanel";
import { Stage } from "../features/stage/Stage";
import { useStage } from "../features/stage/store";
import { Sheet } from "../shared/ui/Sheet";
import { Sky } from "../shared/ui/Sky";
import { useSkyPhase } from "../shared/lib/sky";
import { stopCamera } from "../features/camera/camera";
import { session, setWalkie } from "../features/voice/controller";
import { StudioScreen } from "../features/studio/StudioScreen";
import { PhoneRecorder } from "../features/pocket/PhoneRecorder";
import { recordBlock } from "../features/pocket/recorder";
import { useStudio } from "../features/studio/store";
import { inTelegram } from "../shared/lib/telegram";
import { DESKTOP_QUERY, useMediaQuery } from "./useMediaQuery";

function isTyping(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** Two layouts on the landing's sky (decision of 05.12.2026): laptop (3 columns, a phone-sized stage in the middle)
 *  and phone (the header on the sky, the stage below it). */
export function AppShell() {
  const { t } = useTranslation();
  // Inside Telegram the app is always the phone one, however wide the window (F-4c).
  const desktop = useMediaQuery(DESKTOP_QUERY) && !inTelegram();
  const phase = useSkyPhase();
  const profile = useProfile();
  const { status } = useAuth();
  const chatOpen = useStage((s) => s.chatOpen);
  const setChatOpen = useStage((s) => s.setChatOpen);
  const scene = useStage((s) => s.scene);
  const hasScript = useContent((s) => s.script !== null);
  // The laptop studio (design §1): the shoot scene with a script, full screen, on a laptop only.
  const studio = desktop && scene === "shoot" && hasScript;
  // The phone recorder (pocket Efi §4): the same scene on a phone, the camera full screen. No camera, no access or no
  // MediaRecorder — the old prompter (F-42) with a toast; the next visit to the scene tries again.
  const [noCamera, setNoCamera] = useState(false);
  const wantRecorder = !desktop && scene === "shoot" && hasScript;
  const block = recordBlock();
  const recorderOk = block === null && !noCamera;
  useHistory();
  useRationSync();
  useContentSync();
  useResearchSync();
  usePocketLifecycle();

  // Keys (SPEC §11.2): Space starts, interrupts, or (walkie-talkie) records while held; Esc pauses.
  useEffect(() => {
    const own = (e: KeyboardEvent) => !isTyping(e.target) && !(e.target instanceof HTMLButtonElement && e.code === "Space");
    const down = (e: KeyboardEvent) => {
      // The laptop studio has its own keys (design §5); a clicker sends PageUp / PageDown.
      if (useStudio.getState().open && !isTyping(e.target)) {
        const st = useStudio.getState();
        const act: Record<string, () => void> = {
          ArrowRight: () => st.command("next", Date.now()),
          PageDown: () => st.command("next", Date.now()),
          ArrowLeft: () => st.command("back", Date.now()),
          PageUp: () => st.command("back", Date.now()),
          Space: () => st.togglePause(),
          ArrowUp: () => st.nudge(1),
          ArrowDown: () => st.nudge(-1),
          Escape: () => st.command("stop", Date.now()),
        };
        const run = act[e.code];
        if (!run) return;
        if (e.code !== "Escape") e.preventDefault(); // Esc also leaves full screen: the browser keeps it
        if (!e.repeat) run();
        return;
      }
      // Teleprompter by arrows (F-42).
      if ((e.code === "ArrowRight" || e.code === "ArrowLeft") && useStage.getState().scene === "shoot" && !isTyping(e.target)) {
        e.preventDefault();
        useContent.getState().goStep(e.code === "ArrowRight" ? 1 : -1);
        return;
      }
      if (e.code === "Escape") {
        if (session.active) void session.pause();
        return;
      }
      if (e.code !== "Space" || !own(e)) return;
      e.preventDefault();
      if (e.repeat) return;
      if (session.walkie) void session.holdStart();
      else void session.press();
    };
    const up = (e: KeyboardEvent) => {
      // In the studio space is the pause, even on a focused switch (a button would click on key up).
      if (e.code === "Space" && useStudio.getState().open && !isTyping(e.target)) {
        e.preventDefault();
        return;
      }
      if (e.code === "Space" && session.walkie && own(e)) void session.holdEnd();
    };
    // F-18: a hidden tab or a locked screen pauses at once.
    const vis = () => {
      if (document.visibilityState === "hidden" && session.active) void session.pause();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);

  // The laptop screen stands still (06.12.2026): the layout fits the window, so the page's own scroll is off while the
  // app is open; the sign-in page keeps it (a short window needs it there).
  useEffect(() => {
    if (!desktop) return;
    document.documentElement.classList.add("app-fixed");
    return () => document.documentElement.classList.remove("app-fixed");
  }, [desktop]);

  useEffect(() => {
    if (scene !== "shoot") setNoCamera(false);
  }, [scene]);
  useEffect(() => {
    if (wantRecorder && !recorderOk) useStage.getState().showToast(t(block === "telegram" ? "toast.no_recorder_tg" : "toast.no_recorder"));
  }, [wantRecorder, recorderOk, block, t]);

  // Walkie-talkie mode is a profile setting (F-19).
  const walkie = profile.data?.walkie_mode ?? false;
  useEffect(() => {
    if (!useStudio.getState().open) void setWalkie(walkie); // the studio gives it back when it closes
  }, [walkie]);

  // Leaving the account clears the conversation of the previous person and turns the microphone and camera off.
  useEffect(() => {
    if (status === "signed_out") {
      useChat.getState().clear();
      void session.stop();
      stopCamera();
    }
  }, [status]);

  const name = profile.data?.assistant_name ?? "";
  const userName = profile.data?.display_name ?? profile.data?.first_name ?? "";
  const timezone = profile.data?.timezone ?? "Asia/Bishkek";

  if (studio) {
    return (
      <div className={`relative h-full ${phase === "night" ? "night" : ""}`}>
        <Sky phase={phase} wide />
        <StudioScreen walkie={walkie} />
      </div>
    );
  }

  if (wantRecorder && recorderOk) {
    return (
      <div className="relative h-dvh">
        <PhoneRecorder walkie={walkie} onUnavailable={() => setNoCamera(true)} />
      </div>
    );
  }

  if (desktop) {
    return (
      <div className={`relative h-full ${phase === "night" ? "night" : ""}`}>
        <Sky phase={phase} wide />
        <div className="relative z-10 h-full grid grid-cols-[clamp(256px,22vw,304px)_1fr_clamp(300px,26vw,372px)]">
          <div className="min-h-0 flex py-4 pl-4">
            <PlanPanel timezone={timezone} />
          </div>
          <main className="stage-col min-w-0 min-h-0 flex items-center justify-center">
            <Stage assistantName={name} userName={userName} variant="card" />
          </main>
          <div className="min-h-0 flex py-4 pr-4">
            <aside className="panel-card flex-1 min-h-0 overflow-hidden" aria-label={t("chat.title")}>
              <ConversationPanel />
            </aside>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative h-dvh ${phase === "night" ? "night" : ""}`}>
      <Sky phase={phase} wide={false} />
      <div className="relative z-10 h-full flex justify-center">
        <main className="h-full w-full max-w-[520px] flex flex-col pt-[var(--safe-top)]">
          <Stage assistantName={name} userName={userName} variant="full" />
        </main>
      </div>
      <MenuSheet />
      <Sheet open={chatOpen} onClose={() => setChatOpen(false)} title={t("chat.title")}>
        <div className="h-[60dvh] -mx-5"><ConversationPanel showHeader={false} /></div>
      </Sheet>
    </div>
  );
}
