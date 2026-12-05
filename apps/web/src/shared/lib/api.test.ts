import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./supabase", () => ({
  functionsUrl: (name: string) => `https://x.test/functions/v1/${name}`,
  functionHeaders: (token?: string) => (token ? { apikey: "k", Authorization: `Bearer ${token}` } : { apikey: "k" }),
}));

const { ApiError, photoAction, voiceTurn } = await import("./api");

function sse(text: string): Response {
  return new Response(text, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("voiceTurn", () => {
  it("sends idea=1 for an idea turn and passes the idea event through", async () => {
    const fetchMock = vi.fn(async () => sse(
      'event: idea\ndata: {"id":5,"text":"снять утро с малышом","duplicate":false}\n\n'
      + 'event: done\ndata: {"message_id":null,"timings":{},"voice_seconds_left":10}\n\n',
    ));
    vi.stubGlobal("fetch", fetchMock);
    const events = [];
    for await (const ev of voiceTurn({ audio: new Blob(["a"]), idea: true, scene: "task", token: "t" })) events.push(ev);
    const form = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form.get("idea")).toBe("1");
    expect(events[0]).toEqual({ type: "idea", data: { id: 5, text: "снять утро с малышом", duplicate: false } });
    expect(events[1]?.type).toBe("done");
  });

  it("sends no idea field on a normal turn", async () => {
    const fetchMock = vi.fn(async () => sse('event: done\ndata: {"message_id":1,"timings":{},"voice_seconds_left":1}\n\n'));
    vi.stubGlobal("fetch", fetchMock);
    for await (const _ of voiceTurn({ text: "привет", scene: null, token: "t" })) void _;
    const form = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form.has("idea")).toBe(false);
  });
});

describe("photoAction", () => {
  it("sends the action and the frame as multipart", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [], ration: {}, soft: false }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const r = await photoAction<{ soft: boolean }>("food_photo", new Blob(["jpeg"], { type: "image/jpeg" }), "t");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://x.test/functions/v1/app-actions");
    const form = init.body as FormData;
    expect(form.get("action")).toBe("food_photo");
    expect(form.get("frame")).toBeInstanceOf(Blob);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer t");
    expect(r.soft).toBe(false);
  });

  it("turns a 422 not_food into ApiError('not_food')", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { code: "not_food", message: "no food" } }), { status: 422 })));
    const err = await photoAction("food_photo", new Blob(["x"]), "t").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe("not_food");
    expect((err as InstanceType<typeof ApiError>).status).toBe(422);
  });

  it("turns a failed fetch into ApiError('network')", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
    const err = await photoAction("place_check", new Blob(["x"]), null).catch((e: unknown) => e);
    expect((err as InstanceType<typeof ApiError>).code).toBe("network");
  });
});
