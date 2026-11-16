import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { runTurn } from "./turn";
import { useChat } from "./store";
import { captureFrame } from "../camera/camera";

export const MAX_TEXT = 500;

/** Sends one typed message (F-12): the same turn as a spoken one, without sound. */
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
    // With the camera on, a typed question about what is in frame sees it too (F-24).
    const out = await runTurn({ text, frame: await captureFrame() }, t);
    if (out.unauthorized) await signOut();
    return true;
  }, [t, signOut]);
}
