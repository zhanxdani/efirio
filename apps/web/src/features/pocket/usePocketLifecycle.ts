// When the phone opens «Дело на 10 минут» by itself (pocket Efi §1): at start, and back from the background after
// 30 minutes or more — unless «Хватит на сегодня» was pressed today, a shoot, a task's own screen (stories) or a voice
// turn is running, or a video is being recorded. «Заходила» (touch_seen) is marked at start and on every return, on a laptop too.
import { useEffect, useRef } from "react";
import { isDesktopNow } from "../../app/useMediaQuery";
import { useAuth } from "../auth/AuthProvider";
import { useProfile } from "../auth/useProfile";
import { touchSeen } from "../content/store";
import { localDay } from "../ration/store";
import { isTaskScreen, useStage } from "../stage/store";
import { useVoice } from "../voice/controller";
import { usePocket } from "./store";

const BUSY_VOICE = new Set(["recording", "thinking", "speaking"]);

export function usePocketLifecycle(): void {
  const { userId } = useAuth();
  const timezone = useProfile().data?.timezone ?? "Asia/Bishkek";
  const tz = useRef(timezone);
  tz.current = timezone;
  const started = useRef<string | null>(null);

  // Start: once per signed-in person.
  useEffect(() => {
    if (!userId || started.current === userId) return;
    started.current = userId;
    void touchSeen();
    if (isDesktopNow()) return;
    const enough = usePocket.getState().isEnough(localDay(new Date(), tz.current));
    useStage.getState().setScene(enough ? "today" : "task");
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const onVisibility = () => {
      const now = Date.now();
      const pocket = usePocket.getState();
      if (document.visibilityState === "hidden") {
        pocket.hide(now);
        return;
      }
      void touchSeen();
      if (isDesktopNow() || !pocket.shouldOpenOnReturn(now)) return;
      pocket.hide(now); // counted once: the next return measures from the next hide
      const stage = useStage.getState();
      if (stage.scene === "shoot" || (stage.scene === "task" && isTaskScreen(stage.pocketView)) || pocket.recording || BUSY_VOICE.has(useVoice.getState().status)) return;
      const enough = pocket.isEnough(localDay(new Date(now), tz.current));
      stage.setScene(enough ? "today" : "task");
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [userId]);
}
