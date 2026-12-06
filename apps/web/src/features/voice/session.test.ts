import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTOPAUSE_MS, ECHO_TAIL_MS, VoiceSession } from "./session";
import type { AudioIo, PlayerLike, SessionDeps, TurnResult, VadEvents, VoiceStatus } from "./session";
import type { Say } from "./player";

/** A fake room: the VAD fires whenever "sound" is heard, unless it is paused; the player "speaks" for a while. */
class Room {
  vad: VadEvents | null = null;
  vadRunning = false;
  vadCreated = 0;
  opened = 0;
  closed = 0;
  deny = false;
  /** Every phrase the VAD delivered to the session. */
  delivered = 0;
  speakMs = 1500;

  /** Something makes noise in the room (the blogger or our own speaker). */
  sound(seconds = 1) {
    if (!this.vadRunning || !this.vad) return;
    this.vad.onSpeechStart();
    this.delivered++;
    this.vad.onSpeechEnd(new Float32Array(16000 * seconds));
  }
}

interface Quiet {
  on: boolean;
  send: (audio: Float32Array) => Promise<TurnResult>;
}

/** A video take is being recorded with this session's microphone (the phone recorder). */
let holding = false;

function makeSession(
  room: Room,
  turn: (n: number, onSay: (s: Say) => void) => Promise<TurnResult>,
  quiet: Quiet = { on: false, send: () => Promise.resolve({ limit: false, unauthorized: false }) },
) {
  const unauthorized: number[] = [];
  const statuses: VoiceStatus[] = [];
  const pauses: number[] = [];
  let turnNo = 0;
  const io: AudioIo<object> = {
    open: () => {
      if (room.deny) return Promise.reject(new DOMException("no", "NotAllowedError"));
      room.opened++;
      return Promise.resolve({});
    },
    close: () => {
      room.closed++;
      return Promise.resolve();
    },
    createVad: (_a, ev) => {
      room.vad = ev;
      room.vadCreated++;
      return Promise.resolve({
        start: () => ((room.vadRunning = true), Promise.resolve()),
        pause: () => ((room.vadRunning = false), Promise.resolve()),
        destroy: () => ((room.vadRunning = false), Promise.resolve()),
      });
    },
    createRecorder: () => {
      let t0 = 0;
      return {
        start: () => void (t0 = Date.now()),
        stop: () => new Float32Array(Math.round(((Date.now() - t0) / 1000) * 16000)),
      };
    },
    createPlayer: (_a, hooks): PlayerLike => {
      let says = 0;
      let stopped = false;
      let resolveDrain: (() => void) | null = null;
      return {
        enqueue: () => {
          says++;
          if (says === 1) hooks.onSpeaking();
          // While our own voice plays, the room hears it too.
          room.sound(0.5);
        },
        drain: () =>
          new Promise<void>((r) => {
            if (stopped || says === 0) return r();
            resolveDrain = r;
            setTimeout(() => r(), room.speakMs);
          }),
        stop: () => {
          stopped = true;
          resolveDrain?.();
        },
      };
    },
  };
  const deps: SessionDeps<object> = {
    io,
    runTurn: (_a, _sig, onSay) => turn(++turnNo, onSay),
    onStatus: (s) => statuses.push(s),
    onMicError: () => {},
    onPause: () => pauses.push(Date.now()),
    onUnauthorized: () => void unauthorized.push(1),
    isQuiet: () => quiet.on,
    holdOpen: () => holding,
    sendQuiet: (a) => quiet.send(a),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  };
  return { session: new VoiceSession(deps), statuses, pauses, unauthorized, turns: () => turnNo };
}

const answer = (n: number, onSay: (s: Say) => void): Promise<TurnResult> => {
  onSay({ id: `id-${n}-0`, seq: 0, text: "Первое предложение ответа." });
  onSay({ id: `id-${n}-1`, seq: 1, text: "И второе." });
  return Promise.resolve({ limit: false, unauthorized: false });
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const settle = async (ms = 0) => {
  await vi.advanceTimersByTimeAsync(ms);
};

describe("voice session (SPEC §4.4)", () => {
  it("a press starts listening; a phrase goes out; it speaks; it listens again after the echo tail", async () => {
    const room = new Room();
    const { session, statuses } = makeSession(room, answer);
    await session.press();
    expect(session.status).toBe("listening");
    room.sound();
    await settle(0);
    expect(statuses).toContain("thinking");
    expect(session.status).toBe("speaking");
    expect(room.vadRunning).toBe(false); // F-17: the microphone does not listen while it speaks
    await settle(room.speakMs);
    expect(session.status).toBe("speaking"); // echo tail: still not listening
    await settle(ECHO_TAIL_MS);
    expect(session.status).toBe("listening");
    expect(room.vadRunning).toBe(true);
  });

  it("does not hear itself: 10 answers in a row, no extra turns from its own voice (SPEC §15 stage 1)", async () => {
    const room = new Room();
    const { session, turns } = makeSession(room, answer);
    await session.press();
    for (let i = 0; i < 10; i++) {
      room.sound(); // the blogger speaks
      await settle(room.speakMs + ECHO_TAIL_MS + 10);
      expect(session.status).toBe("listening");
    }
    expect(turns()).toBe(10);
    // our own voice was "heard" 20 times by the room, none of it reached the session
    expect(room.delivered).toBe(10);
  });

  it("press while speaking interrupts: voice stops, the microphone listens at once (F-17)", async () => {
    const room = new Room();
    room.speakMs = 10_000;
    const { session, turns } = makeSession(room, answer);
    await session.press();
    room.sound();
    await settle(0);
    expect(session.status).toBe("speaking");
    await session.press();
    expect(session.status).toBe("listening");
    expect(room.vadRunning).toBe(true);
    await settle(20_000); // the old turn never comes back to change the state
    expect(session.status).toBe("listening");
    expect(turns()).toBe(1);
  });

  it("press while thinking cancels the turn", async () => {
    const room = new Room();
    let aborted = false;
    const { session } = makeSession(room, () => new Promise(() => {}));
    await session.press();
    room.sound();
    await settle(0);
    expect(session.status).toBe("thinking");
    const spy = vi.spyOn(AbortController.prototype, "abort").mockImplementation(() => void (aborted = true));
    await session.press();
    spy.mockRestore();
    expect(aborted).toBe(true);
    expect(session.status).toBe("listening");
  });

  it("autopause after 60 s without a phrase; the microphone is released; the camera hook runs (F-18, F-26)", async () => {
    const room = new Room();
    const { session, pauses } = makeSession(room, answer);
    await session.press();
    await settle(AUTOPAUSE_MS - 1000);
    expect(session.status).toBe("listening");
    room.sound(); // a phrase resets the clock
    await settle(room.speakMs + ECHO_TAIL_MS + AUTOPAUSE_MS - 1000);
    expect(session.status).toBe("listening");
    await settle(2000);
    expect(session.status).toBe("paused");
    expect(room.closed).toBe(1);
    expect(pauses.length).toBe(1);
    // a press resumes with a fresh microphone
    await session.press();
    expect(session.status).toBe("listening");
    expect(room.opened).toBe(2);
  });

  it("press while listening pauses; Esc-like pause while speaking stops everything", async () => {
    const room = new Room();
    room.speakMs = 5000;
    const { session } = makeSession(room, answer);
    await session.press();
    await session.press();
    expect(session.status).toBe("paused");
    await session.press();
    room.sound();
    await settle(0);
    await session.pause();
    expect(session.status).toBe("paused");
    await settle(10_000);
    expect(session.status).toBe("paused");
  });

  it("the voice limit ends the session in `limit`; presses do nothing then", async () => {
    const room = new Room();
    const { session } = makeSession(room, () => Promise.resolve({ limit: true, unauthorized: false }));
    await session.press();
    room.sound();
    await settle(10);
    expect(session.status).toBe("limit");
    expect(room.closed).toBe(1);
    await session.press();
    expect(session.status).toBe("limit");
  });

  it("no microphone: back to idle with an explanation, not «нет связи» (F-21)", async () => {
    const room = new Room();
    room.deny = true;
    const errors: unknown[] = [];
    const { session } = makeSession(room, answer);
    (session as unknown as { deps: SessionDeps<object> }).deps.onMicError = (e) => void errors.push(e);
    await session.press();
    expect(session.status).toBe("off");
    expect(errors.length).toBe(1);
  });

  it("walkie-talkie: no VAD; records while held; a tap is ignored (F-19)", async () => {
    const room = new Room();
    const { session, turns } = makeSession(room, answer);
    await session.setWalkie(true);
    await session.holdStart();
    expect(room.vadCreated).toBe(0);
    expect(session.status).toBe("recording");
    await settle(100);
    await session.holdEnd(); // 0.1 s: a tap
    expect(session.status).toBe("listening");
    expect(turns()).toBe(0);

    await session.holdStart();
    await settle(1500);
    void session.holdEnd();
    await settle(0);
    expect(turns()).toBe(1);
    await settle(room.speakMs + ECHO_TAIL_MS);
    expect(session.status).toBe("listening");
    room.sound(); // without a VAD nothing is picked up by itself
    expect(turns()).toBe(1);
  });

  describe("quiet mode (laptop studio: the prompter listens while the blogger reads)", () => {
    it("a phrase goes to sendQuiet, not runTurn; the session keeps listening and the VAD keeps running", async () => {
      const room = new Room();
      const sent: Float32Array[] = [];
      const { session, statuses, turns } = makeSession(room, answer, {
        on: true,
        send: (a) => (sent.push(a), Promise.resolve({ limit: false, unauthorized: false })),
      });
      await session.press();
      room.sound(2);
      await settle(0);
      expect(sent.length).toBe(1);
      expect(sent[0]!.length).toBe(32000);
      expect(turns()).toBe(0);
      expect(statuses).not.toContain("thinking");
      expect(session.status).toBe("listening");
      expect(room.vadRunning).toBe(true);
    });

    it("a second phrase goes out while the first still waits for its answer", async () => {
      const room = new Room();
      let calls = 0;
      const { session } = makeSession(room, answer, { on: true, send: () => (calls++, new Promise(() => {})) });
      await session.press();
      room.sound();
      await settle(0);
      room.sound();
      await settle(0);
      expect(calls).toBe(2);
      expect(session.status).toBe("listening");
    });

    it("an unauthorized answer stops the session and signs out", async () => {
      const room = new Room();
      const { session, unauthorized } = makeSession(room, answer, {
        on: true,
        send: () => Promise.resolve({ limit: false, unauthorized: true }),
      });
      await session.press();
      room.sound();
      await settle(0);
      expect(session.status).toBe("off");
      expect(unauthorized.length).toBe(1);
      expect(room.closed).toBe(1);
    });

    it("a limit answer (a pause for everyone, the month's cap) stops listening, as after a turn", async () => {
      const room = new Room();
      const { session } = makeSession(room, answer, {
        on: true,
        send: () => Promise.resolve({ limit: true, unauthorized: false }),
      });
      await session.press();
      room.sound();
      await settle(0);
      expect(session.status).toBe("limit");
      expect(room.closed).toBe(1);
    });

    it("every phrase restarts the autopause clock (F-18)", async () => {
      const room = new Room();
      const { session } = makeSession(room, answer, {
        on: true,
        send: () => Promise.resolve({ limit: false, unauthorized: false }),
      });
      await session.press();
      await settle(AUTOPAUSE_MS - 1000);
      room.sound();
      await settle(AUTOPAUSE_MS - 1000);
      expect(session.status).toBe("listening");
      await settle(2000);
      expect(session.status).toBe("paused");
    });

    it("while a video take is recording, silence does not pause the session: the microphone is the video's sound", async () => {
      const room = new Room();
      const { session } = makeSession(room, answer, {
        on: true,
        send: () => Promise.resolve({ limit: false, unauthorized: false }),
      });
      await session.press();
      holding = true;
      try {
        await settle(AUTOPAUSE_MS * 2 + 5000); // two minutes without a word: b-roll inside a take
        expect(session.status).toBe("listening");
        expect(room.closed).toBe(0);
        holding = false; // the take is over: the usual minute of silence counts from here
        await settle(AUTOPAUSE_MS + 1000);
        expect(session.status).toBe("paused");
      } finally {
        holding = false;
      }
    });

    it("with isQuiet false everything is as before", async () => {
      const room = new Room();
      let quietCalls = 0;
      const { session, turns } = makeSession(room, answer, {
        on: false,
        send: () => (quietCalls++, Promise.resolve({ limit: false, unauthorized: false })),
      });
      await session.press();
      room.sound();
      await settle(0);
      expect(turns()).toBe(1);
      expect(quietCalls).toBe(0);
      expect(session.status).toBe("speaking");
    });
  });
});
