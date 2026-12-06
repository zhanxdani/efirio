// The stories record button (pocket Efi §5): hold it — it records until let go; a short press starts and the next
// press stops. The recording starts on the press itself, so a hold loses nothing at its start.
export const HOLD_MS = 300;

export interface PressState {
  /** When the button went down, while it is held. */
  down: number | null;
  recording: boolean;
}

export function storyPress(state: PressState, ev: "down" | "up", now: number): { action: "start" | "stop" | null; state: PressState } {
  if (ev === "down") {
    if (state.recording) return { action: "stop", state: { down: null, recording: false } };
    return { action: "start", state: { down: now, recording: true } };
  }
  if (state.recording && state.down !== null && now - state.down >= HOLD_MS) {
    return { action: "stop", state: { down: null, recording: false } };
  }
  return { action: null, state: { ...state, down: null } };
}
