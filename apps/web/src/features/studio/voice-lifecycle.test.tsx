import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScriptFull } from "../../types/db";
import type { AudioIo } from "../voice/session";

// The studio's microphone with the real voice session over a fake room: the paths where the session pauses or
// restarts by itself are the ones a mocked session cannot show.
const startCamera = vi.fn(() => Promise.resolve(true));
vi.mock("../camera/camera", async (orig) => ({
  ...(await orig<typeof import("../camera/camera")>()),
  startCamera: () => startCamera(),
  stopCamera: () => {},
  captureFrame: () => Promise.resolve(null),
}));
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markShot: () => Promise.resolve(),
}));
vi.mock("../voice/controller", async () => {
  const { create } = await import("zustand");
  const { VoiceSession } = await import("../voice/session");
  const useVoice = create(() => ({ status: "off", walkie: false, shootLimited: false, onBreak: false }));
  const io: AudioIo<object> = {
    open: () => Promise.resolve({}),
    close: () => Promise.resolve(),
    createVad: () => Promise.resolve({ start: () => Promise.resolve(), pause: () => Promise.resolve(), destroy: () => Promise.resolve() }),
    createRecorder: () => ({ start: () => {}, stop: () => new Float32Array(0) }),
    createPlayer: () => ({ enqueue: () => {}, drain: () => Promise.resolve(), stop: () => {} }),
  };
  const none = () => Promise.resolve({ limit: false, unauthorized: false });
  const session = new VoiceSession<object>({
    io,
    runTurn: none,
    onStatus: (status) => useVoice.setState({ status }),
    onMicError: () => {},
    onPause: () => {},
    onUnauthorized: () => {},
    isQuiet: () => true,
    sendQuiet: none,
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  });
  return {
    session,
    useVoice,
    micLevel: () => 0,
    setWalkie: (on: boolean) => {
      useVoice.setState({ walkie: on });
      return session.setWalkie(on);
    },
  };
});

const { StudioScreen } = await import("./StudioScreen");
const { useStudio } = await import("./store");
const { DEFAULT_STUDIO_SETTINGS } = await import("./settings");
const { useContent } = await import("../content/store");
const { useStage } = await import("../stage/store");
const { useCamera } = await import("../camera/camera");
const { session, setWalkie } = await import("../voice/controller");
const { AUTOPAUSE_MS } = await import("../voice/session");

const script: ScriptFull = {
  id: 7, title: "Моё утро за 30 секунд", status: "ready", duration_sec: 30,
  hook: "Я встаю в шесть.", beats: [{ label: "кадр 1", text: "Ставлю чайник." }], cta: "Напиши, во сколько встаёшь ты.",
};

function open(camera: boolean, walkie = false) {
  useStudio.setState({ settings: { ...DEFAULT_STUDIO_SETTINGS, camera } });
  useContent.getState().setScript(script);
  useStage.getState().setScene("shoot");
  return render(<StudioScreen walkie={walkie} />);
}
const run = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  await session.stop();
  await setWalkie(false);
  startCamera.mockImplementation(() => {
    useCamera.setState({ on: true, error: null, stream: {} as MediaStream });
    return Promise.resolve(true);
  });
  useCamera.setState({ on: false, error: null, stream: null });
});
afterEach(() => {
  cleanup();
  useStudio.getState().close();
  vi.useRealTimers();
});

describe("the studio's microphone with the real voice session", () => {
  it("the session paused by itself on «Проверь кадр» or «Дубль снят» listens again when the take starts", async () => {
    open(true);
    await run(10);
    expect(session.status).toBe("listening");
    await run(AUTOPAUSE_MS + 100); // a minute fixing the light
    expect([session.status, useStudio.getState().phase]).toEqual(["paused", "check"]);
    fireEvent.click(screen.getByRole("button", { name: "Начать дубль" }));
    await run(10);
    expect([session.status, useStudio.getState().paused]).toEqual(["listening", false]);

    act(() => useStudio.getState().command("shot", Date.now()));
    await run(AUTOPAUSE_MS + 100); // away from the laptop on «Дубль снят»
    expect([session.status, useStudio.getState().phase]).toEqual(["paused", "done"]);
    fireEvent.click(screen.getByRole("button", { name: "Ещё дубль" }));
    await run(10);
    expect(session.status).toBe("listening");
  });

  it("a walkie-talkie user listening when the studio opens: no walkie-talkie, the session listens, the take runs", async () => {
    await act(() => setWalkie(true));
    await act(() => session.start());
    expect(session.status).toBe("listening");
    const view = open(false, true);
    await run(10);
    expect(session.walkie).toBe(false);
    expect(session.status).toBe("listening");
    expect(useStudio.getState().paused).toBe(false);
    view.unmount(); // the profile's walkie-talkie comes back on exit
    await run(10);
    expect(session.walkie).toBe(true);
  });
});
