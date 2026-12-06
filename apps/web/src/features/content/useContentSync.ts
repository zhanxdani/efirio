import { useEffect } from "react";
import { supabase } from "../../shared/lib/supabase";
import { useAuth } from "../auth/AuthProvider";
import { useProfile } from "../auth/useProfile";
import { useStage } from "../stage/store";
import { announceJob } from "../voice/controller";
import { checkJobs, POLL_MS, refreshContent, useContent } from "./store";

/** Keeps topics and scripts fresh (sign-in, scene changes) and watches background jobs (§7.5): Realtime on the
 *  own `jobs` rows, plus a poll every 4 s while something is being written (Realtime may be down or slow). */
export function useContentSync() {
  const { userId, status } = useAuth();
  const timezone = useProfile().data?.timezone ?? null;
  const scene = useStage((s) => s.scene);
  const watching = useContent((s) => s.jobs.length > 0);
  // A scene from the server may say «пишется» before we know the job ids: read the pending jobs under RLS.
  const writing = useContent((s) => (s.today?.writing ?? 0) + (s.scripts?.writing ?? 0));

  useEffect(() => {
    if (status === "signed_out") useContent.getState().reset();
  }, [status]);

  useEffect(() => {
    if (!userId || !timezone) return;
    useContent.setState({ owner: { userId, timezone } });
    void refreshContent(["today"]);
  }, [userId, timezone]);

  useEffect(() => {
    if (scene === "today") void refreshContent(["today"]);
    if (scene === "scripts") void refreshContent(["scripts", "ideas"]); // the idea bank lives there too (pocket Efi §6)
    if (scene === "locations") void refreshContent(["locations"]);
  }, [scene]);

  useEffect(() => {
    if (writing > 0 && !watching) void refreshContent(["today", "scripts"]);
  }, [writing, watching]);

  useEffect(() => {
    if (!watching) return;
    // checkJobs drops finished jobs from the watch list, which ends this effect at once: the announcement must not
    // depend on it, so a finished job is always refreshed and announced to the end.
    const tick = async () => {
      const finished = await checkJobs();
      if (finished.length === 0) return;
      await refreshContent(["today", "scripts"]);
      for (const j of finished) await announceJob(j.id);
    };
    const id = setInterval(() => void tick(), POLL_MS);
    // Realtime: a change of an own job row wakes the check at once (RLS applies to the subscription too).
    const channel = userId
      ? supabase().channel(`jobs-${userId}`)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "jobs", filter: `user_id=eq.${userId}` }, () => void tick())
        .subscribe()
      : null;
    return () => {
      clearInterval(id);
      if (channel) void supabase().removeChannel(channel);
    };
  }, [watching, userId]);
}
