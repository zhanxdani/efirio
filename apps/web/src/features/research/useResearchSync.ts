import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/AuthProvider";
import { useProfile } from "../auth/useProfile";
import { refreshContent } from "../content/store";
import { useStage } from "../stage/store";
import { isOpen, POLL_MS, refreshResearch, useResearch } from "./store";

/** Keeps the research scene fresh and watches a run while it goes (§9.6.2): a poll every 10 s, the run lives in
 *  the database, so a closed tab misses nothing. When it ends, today's topics are read again and a toast says so. */
export function useResearchSync() {
  const { t } = useTranslation();
  const { userId, status } = useAuth();
  const timezone = useProfile().data?.timezone ?? null;
  const scene = useStage((s) => s.scene);
  const open = useResearch((s) => isOpen(s.view));
  const wasOpen = useRef(false);

  useEffect(() => {
    if (status === "signed_out") useResearch.getState().reset();
  }, [status]);

  useEffect(() => {
    if (!userId || !timezone) return;
    useResearch.setState({ owner: { userId, timezone } });
    void refreshResearch();
  }, [userId, timezone]);

  // the competitors' count of the settings: the scene on a laptop, the menu sheet's page on a phone
  const settingsSheet = useStage((s) => s.menuOpen && s.menuPage === "settings");
  useEffect(() => {
    if (scene === "research" || scene === "settings" || settingsSheet) void refreshResearch();
  }, [scene, settingsSheet]);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const id = setInterval(() => void refreshResearch(), POLL_MS);
      return () => clearInterval(id);
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const v = useResearch.getState().view;
    useStage.getState().showToast(v?.run?.state === "failed" ? t("research.toast_failed") : t("research.toast_done"));
    void refreshContent(["today", "scripts"]);
  }, [open, t]);
}
