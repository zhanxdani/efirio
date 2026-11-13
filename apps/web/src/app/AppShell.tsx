import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../features/auth/AuthProvider";
import { useProfile } from "../features/auth/useProfile";
import { ConversationPanel } from "../features/conversation/ConversationPanel";
import { useHistory } from "../features/conversation/useHistory";
import { useChat } from "../features/conversation/store";
import { MenuSheet } from "../features/stage/MenuSheet";
import { PlanPanel } from "../features/stage/PlanPanel";
import { Stage } from "../features/stage/Stage";
import { useStage } from "../features/stage/store";
import { Sheet } from "../shared/ui/Sheet";
import { DESKTOP_QUERY, useMediaQuery } from "./useMediaQuery";

function isTyping(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}

/** Two layouts of the «Вертикаль» shell: laptop (3 columns) and phone (the stage is the screen). */
export function AppShell() {
  const { t } = useTranslation();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const profile = useProfile();
  const { status } = useAuth();
  const chatOpen = useStage((s) => s.chatOpen);
  const setChatOpen = useStage((s) => s.setChatOpen);
  const showToast = useStage((s) => s.showToast);
  useHistory();

  // Space is the voice key (stage 1); for now it only says so.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isTyping(e.target) && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        showToast(t("voice.coming"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showToast, t]);

  // Leaving the account clears the conversation of the previous person.
  useEffect(() => {
    if (status === "signed_out") useChat.getState().clear();
  }, [status]);

  const name = profile.data?.assistant_name ?? "";
  const timezone = profile.data?.timezone ?? "Asia/Bishkek";

  if (desktop) {
    return (
      <div className="h-full grid grid-cols-[272px_1fr_340px] bg-page">
        <PlanPanel timezone={timezone} />
        <main className="stage-col min-w-0 min-h-0 flex items-center justify-center">
          <Stage assistantName={name} variant="card" />
        </main>
        <aside className="bg-panel border-l border-line min-h-0" aria-label={t("chat.title")}>
          <ConversationPanel />
        </aside>
      </div>
    );
  }

  return (
    <div className="h-dvh bg-stage flex justify-center">
      <main className="h-full w-full max-w-[520px]">
        <Stage assistantName={name} variant="full" />
      </main>
      <MenuSheet />
      <Sheet open={chatOpen} onClose={() => setChatOpen(false)} title={t("chat.title")}>
        <div className="h-[60dvh] -mx-5"><ConversationPanel showHeader={false} /></div>
      </Sheet>
    </div>
  );
}
