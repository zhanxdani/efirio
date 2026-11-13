import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, voiceTurn } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import { useAuth } from "../auth/AuthProvider";
import { useStage } from "../stage/store";
import { isScene } from "../../types/db";
import { useChat } from "./store";

export const MAX_TEXT = 500;

/** Sends one text message and plays the answer events into the chat and the stage. */
export function useSend() {
  const { t } = useTranslation();
  const { signOut } = useAuth();

  return useCallback(async (raw: string): Promise<boolean> => {
    const text = raw.trim();
    const chat = useChat.getState();
    if (chat.busy || [...text].length < 2) return false;
    if (text.length > MAX_TEXT) {
      chat.addError(t("chat.error.too_long"));
      return false;
    }

    chat.addUser(text);
    chat.setBusy(true);
    const assistantId = chat.startAssistant();
    const stage = useStage.getState();
    try {
      const { data } = await supabase().auth.getSession(); // refreshes an expired token
      const token = data.session?.access_token;
      if (!token) throw new ApiError("unauthorized", "no session", 401);

      for await (const ev of voiceTurn({ text, scene: stage.scene, token })) {
        switch (ev.type) {
          case "scene":
            if (isScene(ev.data.scene)) {
              useStage.getState().setScene(ev.data.scene);
              useStage.getState().setChatOpen(false);
            }
            break;
          case "say":
            useChat.getState().appendAssistant(assistantId, ev.data.text);
            break;
          case "toast":
            useStage.getState().showToast(ev.data.key);
            break;
          case "error":
            if (ev.data.code === "cap_reached" || ev.data.code === "paused") {
              // The «Перерыв» screen is the answer: close the chat sheet so it is seen.
              useStage.getState().setPause(ev.data.code === "paused" ? { kind: "paused" } : { kind: "cap", until: ev.data.until ?? null });
              useStage.getState().setChatOpen(false);
            } else {
              const key = `chat.error.${ev.data.code}`;
              useChat.getState().addError(t(key, { defaultValue: t("chat.error.unknown") }));
            }
            break;
          case "done":
            // A turn went through: whatever break was shown is over (cap raised, /resume_all).
            if (useStage.getState().pause) useStage.getState().setPause(null);
            break;
          default:
            break;
        }
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "unauthorized") await signOut();
      else useChat.getState().addError(t(e instanceof ApiError && e.code === "network" ? "chat.error.network" : "chat.error.unknown"));
    } finally {
      useChat.getState().finishAssistant(assistantId);
      useChat.getState().setBusy(false);
    }
    return true;
  }, [t, signOut]);
}
