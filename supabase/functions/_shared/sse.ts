// Server-sent events for voice-turn (SPEC §7.1, §9.3) and the sentence splitter behind the `say` events.

const enc = new TextEncoder();

export function sseEvent(type: string, data: unknown): Uint8Array {
  return enc.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}

export type Send = (type: string, data: unknown) => void;

/** Cuts a stream of text into sentences on . ? ! … followed by whitespace; a sentence shorter than minLen
 *  is merged with the next one. "68,4" and "3.5" are not boundaries (no whitespace after the dot).
 *  Until the first piece goes out, a clause boundary (, ; : — followed by whitespace) also cuts once the piece is
 *  at least firstClauseMin long: the first sound starts sooner (SPEC N-1). TODO(spec): §7.1 says sentences; the
 *  first piece may be a clause. */
export class SentenceSplitter {
  private buf = "";
  private emitted = false;
  /** firstClauseMin = Infinity (default): sentence ends only. */
  constructor(private readonly minLen = 12, private readonly firstClauseMin = Infinity) {}

  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    const re = this.emitted ? /[.?!…]+(?=\s)/g : /[.?!…]+(?=\s)|[,;:—–]+(?=\s)/g;
    let start = 0;
    for (let m = re.exec(this.buf); m; m = re.exec(this.buf)) {
      const end = m.index + m[0].length;
      const sentence = this.buf.slice(start, end).trim();
      const clause = !/[.?!…]/.test(m[0]);
      if (clause && (this.emitted || sentence.length < this.firstClauseMin)) continue;
      if (sentence.length >= this.minLen) {
        out.push(sentence);
        start = end;
        if (!this.emitted) {
          this.emitted = true;
          re.lastIndex = end;
        }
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
