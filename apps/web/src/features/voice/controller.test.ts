import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnOutcome, TurnRequest } from "../conversation/turn";
import type { ScriptFull } from "../../types/db";
import type { SessionDeps } from "./session";

const requests: TurnRequest[] = [];
let outcome: TurnOutcome = { ok: true, limit: false, unauthorized: false, shootLimit: false, idea: null, error: null };
let events: ((req: TurnRequest) => void) | null = null;
vi.mock("../conversation/turn", () => ({
  runTurn: (req: TurnRequest) => {
    requests.push(req);
    events?.(req);
    return Promise.resolve(outcome);
  },
}));
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markShot: () => Promise.resolve(),
}));

const { session, useVoice, SHOOT_TAIL_SECONDS } = await import("./controller");
const { useStage } = await import("../stage/store");
const { useStudio } = await import("../studio/store");
const { useContent } = await import("../content/store");

const deps = (session as unknown as { deps: SessionDeps<unknown> }).deps;
const script: ScriptFull = {
  id: 7, title: "Утро", status: "ready", duration_sec: 30,
  hook: "Я встаю в шесть — и вот что я делаю первым делом.",
  beats: [{ label: "кадр 1", text: "Ставлю чайник и открываю шторы: свет — мой будильник." }],
  cta: "Напиши в комментариях, во сколько встаёшь ты.",
};

beforeEach(() => {
  requests.length = 0;
  events = null;
  outcome = { ok: true, limit: false, unauthorized: false, shootLimit: false, idea: null, error: null };
  useStudio.getState().close();
  useStage.getState().setScene("today");
  useStage.getState().setScene("shoot");
  useContent.getState().setScript(script);
});

describe("voice controller in the shoot scene", () => {
  it("is quiet only in the shoot scene", () => {
    expect(deps.isQuiet()).toBe(true);
    useStage.getState().setScene("today");
    expect(deps.isQuiet()).toBe(false);
  });

  it("holds the microphone open through silence only while a phone take is recording", async () => {
    const { usePocket } = await import("../pocket/store");
    expect(deps.holdOpen?.()).toBe(false);
    usePocket.getState().setRecording(true);
    expect(deps.holdOpen?.()).toBe(true);
    usePocket.getState().setRecording(false);
    expect(deps.holdOpen?.()).toBe(false);
  });

  it("phone prompter: sends the last 5 s, mode shoot and the script, no pos and no callbacks", async () => {
    await deps.sendQuiet(new Float32Array(16000 * 8));
    const r = requests[0]!;
    expect(r.mode).toBe("shoot");
    expect(r.scriptId).toBe(7);
    expect(r.pos).toBeUndefined();
    expect(r.onPosition).toBeUndefined();
    expect(r.onCommand).toBeUndefined();
    expect(r.frame ?? null).toBeNull();
    // WAV: 44-byte header + 16-bit samples
    expect(r.audio!.size).toBe(44 + SHOOT_TAIL_SECONDS * 16000 * 2);
  });

  it("laptop studio: sends pos, a position moves the studio prompter, a command goes to the studio", async () => {
    useStudio.getState().openFor(script, 0);
    useStudio.getState().startTake(0);
    const seen: number[] = [];
    events = (req) => {
      req.onPosition?.(11); // the second step starts at word 11
      seen.push(useStudio.getState().p.word);
      expect(req.onCommand?.("next")).toBe(true); // → the call to action, word 19
      seen.push(useStudio.getState().p.word);
    };
    await deps.sendQuiet(new Float32Array(16000));
    expect(requests[0]!.pos).toBe(0);
    expect(seen).toEqual([11, 19]);
  });

  it("the shoot limit stops sending until the shoot scene opens again", async () => {
    outcome = { ok: true, limit: false, unauthorized: false, shootLimit: true, idea: null, error: null };
    const r = await deps.sendQuiet(new Float32Array(16000));
    expect(r).toEqual({ limit: false, unauthorized: false });
    expect(useVoice.getState().shootLimited).toBe(true);
    expect(useStage.getState().toast).toBe("Голосовые команды на сегодня закончились — листай клавишами");
    await deps.sendQuiet(new Float32Array(16000));
    expect(requests.length).toBe(1);
    useStage.getState().setScene("today");
    useStage.getState().setScene("shoot");
    expect(useVoice.getState().shootLimited).toBe(false);
  });

  it("a break (paused for everyone, the month's cap): the phone prompter stops listening; the studio stops sending", async () => {
    outcome = { ok: false, limit: true, unauthorized: false, shootLimit: false, idea: null, error: null };
    expect(await deps.sendQuiet(new Float32Array(16000))).toEqual({ limit: true, unauthorized: false });
    // the studio keeps the microphone (the text follows the voice), says why, and sends nothing more
    useStudio.getState().openFor(script, 0);
    expect(await deps.sendQuiet(new Float32Array(16000))).toEqual({ limit: false, unauthorized: false });
    expect(useVoice.getState().onBreak).toBe(true);
    await deps.sendQuiet(new Float32Array(16000));
    expect(requests.length).toBe(2);
    useStage.getState().setScene("today");
    useStage.getState().setScene("shoot");
    expect(useVoice.getState().onBreak).toBe(false);
  });

  it("an unauthorized quiet answer is passed back to the session", async () => {
    outcome = { ok: false, limit: false, unauthorized: true, shootLimit: false, idea: null, error: null };
    expect(await deps.sendQuiet(new Float32Array(16000))).toEqual({ limit: false, unauthorized: true });
  });

  it("no microphone in the studio: its mic switch goes off and the studio explains it, no toast", () => {
    useStudio.getState().openFor(script, 0);
    useStage.getState().showToast(null);
    deps.onMicError(new DOMException("no", "NotAllowedError"));
    expect(useStudio.getState().settings.mic).toBe(false);
    expect(useStudio.getState().micBlocked).toBe(true);
    expect(useStage.getState().toast).toBeNull();
    useStudio.getState().setSetting("mic", true);
  });
});
