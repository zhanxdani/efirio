import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../features/auth/AuthProvider";
import { useProfile } from "../features/auth/useProfile";
import { ConversationPanel } from "../features/conversation/ConversationPanel";
import { useHistory } from "../features/conversation/useHistory";
import { useRationSync } from "../features/ration/useRationSync";
import { useContentSync } from "../features/content/useContentSync";
import { useResearchSync } from "../features/research/useResearchSync";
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
import { DESKTOP_QUERY, useMediaQuery } from "./useMediaQuery";

function isTyping(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** Two layouts on the landing's sky (decision of 05.12.2026): laptop (3 columns, a phone-sized stage in the middle)
 *  and phone (the header on the sky, the stage below it). */
export function AppShell() {
  const { t } = useTranslation();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const phase = useSkyPhase();
  const profile = useProfile();
  const { status } = useAuth();
  const chatOpen = useStage((s) => s.chatOpen);
  const setChatOpen = useStage((s) => s.setChatOpen);
  useHistory();
  useRationSync();
  useContentSync();
  useResearchSync();

  // Keys (SPEC §11.2): Space starts, interrupts, or (walkie-talkie) records while held; Esc pauses.
  useEffect(() => {
    const own = (e: KeyboardEvent) => !isTyping(e.target) && !(e.target instanceof HTMLButtonElement && e.code === "Space");
    const down = (e: KeyboardEvent) => {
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

  // Walkie-talkie mode is a profile setting (F-19).
  const walkie = profile.data?.walkie_mode ?? false;
  useEffect(() => setWalkie(walkie), [walkie]);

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
        <main className="h-full w-full max-w-[520px] flex flex-col pt-[env(safe-area-inset-top)]">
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
