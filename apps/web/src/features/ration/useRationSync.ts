import { useEffect } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useProfile } from "../auth/useProfile";
import { useStage } from "../stage/store";
import { refreshRation, useRation } from "./store";

/** Keeps the ration fresh for the memory chip and the scene: on sign-in and every time the ration scene opens. */
export function useRationSync() {
  const { userId, status } = useAuth();
  const timezone = useProfile().data?.timezone ?? null;
  const scene = useStage((s) => s.scene);

  useEffect(() => {
    if (status === "signed_out") useRation.getState().reset();
  }, [status]);

  useEffect(() => {
    if (!userId || !timezone) return;
    useRation.setState({ owner: { userId, timezone } });
    void refreshRation(userId, timezone);
  }, [userId, timezone]);

  useEffect(() => {
    const owner = useRation.getState().owner;
    if (scene === "ration" && owner) void refreshRation(owner.userId, owner.timezone);
  }, [scene]);
}
