// Server-sent events for voice-turn (SPEC §7.1, §9.3) and the sentence splitter behind the `say` events.

const enc = new TextEncoder();

export function sseEvent(type: string, data: unknown): Uint8Array {
  return enc.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

export type Send = (type: string, data: unknown) => void;

/** Cuts a stream of text into sentences on . ? ! … followed by whitespace; a sentence shorter than minLen
 *  is merged with the next one. "68,4" and "3.5" are not boundaries (no whitespace after the dot). */
export class SentenceSplitter {
  private buf = "";
  constructor(private readonly minLen = 12) {}

  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    const re = /[.?!…]+(?=\s)/g;
    let start = 0;
    for (let m = re.exec(this.buf); m; m = re.exec(this.buf)) {
      const end = m.index + m[0].length;
      const sentence = this.buf.slice(start, end).trim();
      if (sentence.length >= this.minLen) {
        out.push(sentence);
        start = end;
      }
    }
    this.buf = this.buf.slice(start);
    return out;
  }

  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = "";
    return rest ? [rest] : [];
  }
}

export function sseResponse(
  run: (send: Send) => Promise<void>,
  headers: Record<string, string>,
): Response {
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send: Send = (type, data) => {
        if (!closed) controller.enqueue(sseEvent(type, data));
      };
      try {
        await run(send);
      } catch (e) {
        console.error("sse run failed", e);
        send("error", { code: "llm_failed" });
      } finally {
        closed = true;
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: {
      ...headers,
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
