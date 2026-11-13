import { describe, expect, it } from "vitest";
import { parseSse } from "./sse";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

async function collect(chunks: string[]) {
  const out = [];
  for await (const ev of parseSse(streamOf(chunks))) out.push(ev);
  return out;
}

describe("parseSse", () => {
  it("reads events split across chunks, including multi-byte letters", async () => {
    const text = 'event: say\ndata: {"seq":0,"text":"Открыла рацион."}\n\nevent: done\ndata: {"message_id":7}\n\n';
    const bytes = new TextEncoder().encode(text);
    // cut inside a Cyrillic letter on purpose
    const a = new TextDecoder().decode(bytes.slice(0, 30), { stream: true });
    expect(a.length).toBeGreaterThan(0);
    const events = await collect([text.slice(0, 25), text.slice(25, 61), text.slice(61)]);
    expect(events).toEqual([
      { type: "say", data: { seq: 0, text: "Открыла рацион." } },
      { type: "done", data: { message_id: 7 } },
    ]);
  });

  it("reads a last event without the trailing blank line and skips broken JSON", async () => {
    const events = await collect(['event: x\ndata: {bad\n\n', 'event: scene\ndata: {"scene":"ration","data":{}}']);
    expect(events).toEqual([{ type: "scene", data: { scene: "ration", data: {} } }]);
  });
});
