import type { TFunction } from "i18next";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnEvent, TurnInput } from "../../shared/lib/api";
import type { ScriptFull } from "../../types/db";

let events: TurnEvent[] = [];
const inputs: TurnInput[] = [];
vi.mock("../../shared/lib/api", async (orig) => ({
  ...(await orig<typeof import("../../shared/lib/api")>()),
  voiceTurn: async function* (input: TurnInput) {
    inputs.push(input);
    for (const ev of events) yield ev;
  },
}));
vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({ auth: { getSession: () => Promise.resolve({ data: { session: { access_token: "t" } } }) } }),
}));
const markShot = vi.fn((_id: number) => Promise.resolve());
vi.mock("../content/store", async (orig) => ({
  ...(await orig<typeof import("../content/store")>()),
  markShot: (id: number) => markShot(id),
}));

const { runTurn } = await import("./turn");
const { useContent } = await import("../content/store");
const { useChat } = await import("./store");
const { useStage } = await import("../stage/store");

const t = ((k: string) => k) as unknown as TFunction;
const script: ScriptFull = {
  id: 7, title: "Утро", status: "ready", duration_sec: 30,
  hook: "Я встаю в шесть.",
  beats: [{ label: "кадр 1", show: "Крупно чайник", text: "Ставлю чайник." }],
  cta: "Напиши, во сколько встаёшь ты.",
};
const audio = new Blob([new Uint8Array(10)]);
const done = (left: number): TurnEvent => ({ type: "done", data: { message_id: null, timings: {}, voice_seconds_left: left } });

beforeEach(() => {
  events = [];
  inputs.length = 0;
  markShot.mockClear();
  useChat.getState().clear();
  useContent.getState().setScript(null);
  useContent.getState().setScript(script);
  useContent.getState().goStep(1);
});

describe("runTurn in shoot mode (laptop studio)", () => {
  it("passes pos to voiceTurn and a position event reaches onPosition", async () => {
    events = [{ type: "position", data: { word: 16 } }, done(100)];
    const onPosition = vi.fn();
    await runTurn({ audio, mode: "shoot", scriptId: 7, pos: 12, onPosition }, t);
    expect(inputs[0]!.pos).toBe(12);
    expect(onPosition).toHaveBeenCalledWith(16);
  });

  it("a command taken by onCommand leaves the phone prompter alone", async () => {
    events = [{ type: "command", data: { name: "next" } }, { type: "command", data: { name: "shot" } }, done(100)];
    const onCommand = vi.fn((_n: string) => true);
    await runTurn({ audio, mode: "shoot", scriptId: 7, onCommand }, t);
    expect(onCommand.mock.calls.map((c) => c[0])).toEqual(["next", "shot"]);
    expect(useContent.getState().step).toBe(1);
    expect(useContent.getState().script?.status).toBe("ready");
    expect(markShot).not.toHaveBeenCalled();
  });

  it("without onCommand «заново» takes the phone prompter back to the first step", async () => {
    events = [{ type: "command", data: { name: "again" } }, done(100)];
    expect(useContent.getState().step).toBe(1);
    await runTurn({ audio, mode: "shoot", scriptId: 7 }, t);
    expect(useContent.getState().step).toBe(0);
  });

  it("limit_shoot is a shoot limit, not the voice limit, and no error in the chat", async () => {
    events = [{ type: "error", data: { code: "limit_shoot" } }];
    const out = await runTurn({ audio, mode: "shoot", scriptId: 7 }, t);
    expect(out.shootLimit).toBe(true);
    expect(out.limit).toBe(false);
    expect(useChat.getState().bubbles.filter((b) => b.error)).toEqual([]);
  });

  it("done in shoot mode with no seconds left is a shoot limit too", async () => {
    events = [done(0)];
    const out = await runTurn({ audio, mode: "shoot", scriptId: 7 }, t);
    expect(out.shootLimit).toBe(true);
    expect(out.limit).toBe(false);
  });

  it("a background job finishing while shooting: the news and the data come, the shoot scene stays", async () => {
    useStage.getState().setScene("shoot");
    events = [
      { type: "scene", data: { scene: "scripts", data: { scripts: { scripts: [], writing: 0 } } } },
      { type: "say", data: { id: null, seq: 0, text: "Сценарии готовы." } },
      done(100),
    ];
    await runTurn({ event: { event: "job_done", job_id: 3 } }, t);
    expect(useStage.getState().scene).toBe("shoot");
    expect(useContent.getState().scripts).toEqual({ scripts: [], writing: 0 });
    expect(useContent.getState().script?.id).toBe(7);
    expect(useChat.getState().bubbles.at(-1)?.text).toBe("Сценарии готовы.");
  });

  it("done in talk mode with no seconds left stays the voice limit", async () => {
    events = [done(0)];
    const out = await runTurn({ audio }, t);
    expect(out.limit).toBe(true);
    expect(out.shootLimit).toBe(false);
  });
});
