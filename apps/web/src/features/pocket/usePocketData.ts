// Everything the task picker needs (pocket Efi §3), from the stores the app already keeps; when the task scene opens,
// today, the idea box, the places and the times of today's meals are read again.
import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useProfile } from "../auth/useProfile";
import { refreshContent, useContent } from "../content/store";
import { fetchMealTimes, localDay, useRation } from "../ration/store";
import { useStage } from "../stage/store";
import { isIdeaToday, type PocketData } from "./pickTask";
import { usePocket } from "./store";

const DEFAULT_TZ = "Asia/Bishkek";

/** The current time, moving once a minute (meal windows and midnight follow it). */
function useMinute(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function usePocketData(): PocketData {
  const { userId } = useAuth();
  const timezone = useProfile().data?.timezone ?? DEFAULT_TZ;
  const now = useMinute();
  const scene = useStage((s) => s.scene);
  const today = useContent((s) => s.today);
  const ideas = useContent((s) => s.ideas);
  const locations = useContent((s) => s.locations);
  const ration = useRation((s) => s.view);
  const [mealTimes, setMealTimes] = useState<string[] | null>(null);
  const day = localDay(now, timezone);

  useEffect(() => {
    if (scene !== "task") return;
    usePocket.getState().newDay(day);
    void refreshContent(["today", "ideas", "locations"]);
    if (!userId) return;
    let live = true;
    fetchMealTimes(userId, day).then((m) => live && setMealTimes(m)).catch(() => live && setMealTimes(null));
    return () => {
      live = false;
    };
  }, [scene, userId, day]);

  return {
    today,
    ideasCount: ideas ? ideas.length : null,
    ideaToday: ideas ? isIdeaToday(ideas.map((i) => i.created_at), now, timezone) : null,
    locationsCount: locations ? locations.length : null,
    ration,
    mealTimes,
    timezone,
    now,
  };
}
