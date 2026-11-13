import { beforeEach, describe, expect, it } from "vitest";
import { MAX_BUBBLES, useChat } from "./store";

describe("chat store", () => {
  beforeEach(() => useChat.getState().clear());

  it("streams sentences into one assistant bubble and the subtitle", () => {
    const s = useChat.getState();
    s.addUser("покажи рацион");
    const id = s.startAssistant();
    s.appendAssistant(id, "Открыла рацион.");
    expect(useChat.getState().subtitle).toBe("Открыла рацион.");
    s.appendAssistant(id, "Он пока пустой.");
    s.finishAssistant(id);
    const b = useChat.getState().bubbles;
    expect(b.map((x) => x.role)).toEqual(["user", "assistant"]);
    expect(b[1]!.text).toBe("Открыла рацион. Он пока пустой.");
    expect(b[1]!.streaming).toBe(false);
    expect(useChat.getState().subtitle).toBe("Он пока пустой.");
  });

  it("drops an assistant bubble that got no text (an error or a break)", () => {
    const s = useChat.getState();
    s.addUser("привет");
    const id = s.startAssistant();
    s.finishAssistant(id);
    expect(useChat.getState().bubbles.map((x) => x.role)).toEqual(["user"]);
  });

  it("keeps the last 50 bubbles (F-12)", () => {
    const s = useChat.getState();
    for (let i = 0; i < 60; i++) s.addUser(`m${i}`);
    const b = useChat.getState().bubbles;
    expect(b.length).toBe(MAX_BUBBLES);
    expect(b[0]!.text).toBe("m10");
  });
});
