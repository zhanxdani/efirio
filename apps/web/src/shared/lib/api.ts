// Calls to our Edge Functions (SPEC §9).
import { functionHeaders, functionsUrl } from "./supabase";
import { parseSse, type SseEvent } from "./sse";

export interface DeviceStart {
  public_id: string;
  secret: string;
  match_code: string;
  tg_link: string;
  expires_at: string;
}

export interface Session {
  access_token: string;
  refresh_token: string;
}

export type PollResult =
  | { status: "pending" | "denied" | "expired" }
  | { status: "approved"; session: Session };

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

async function postJson<T>(name: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(functionsUrl(name), {
      method: "POST",
      headers: { ...functionHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError("network", "network error", 0);
  }
  const payload = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) throw new ApiError(payload?.error?.code ?? "unknown", payload?.error?.message ?? res.statusText, res.status);
  return payload as T;
}

export const authStart = () => postJson<DeviceStart>("auth-start", {});
export const authPoll = (publicId: string, secret: string) =>
  postJson<PollResult>("auth-poll", { public_id: publicId, secret });
export const authExchange = (token: string) => postJson<{ session: Session }>("auth-exchange", { token });

export type TurnEvent =
  | { type: "scene"; data: { scene: string; data: Record<string, unknown> } }
  | { type: "say"; data: { id: string | null; seq: number; text: string } }
  | { type: "status"; data: { text: string } }
  | { type: "toast"; data: { key: string; params?: Record<string, string | number> } }
  | { type: "tag"; data: { label: string } }
  | { type: "error"; data: { code: string; until?: string; message?: string } }
  | { type: "done"; data: { message_id: number | null; timings: Record<string, number>; voice_seconds_left: number } };

export interface TurnInput {
  text: string;
  scene: string | null;
  token: string;
  signal?: AbortSignal;
}

function toTurnEvent(ev: SseEvent): TurnEvent | null {
  switch (ev.type) {
    case "scene": case "say": case "status": case "toast": case "tag": case "error": case "done":
      return ev as TurnEvent;
    default:
      return null;
  }
}

/** One chat turn (text mode): the answer arrives as events, the way voice will in stage 1. */
export async function* voiceTurn(input: TurnInput): AsyncGenerator<TurnEvent> {
  const form = new FormData();
  form.set("text", input.text);
  if (input.scene) form.set("scene", input.scene);
  let res: Response;
  try {
    res = await fetch(functionsUrl("voice-turn"), {
      method: "POST",
      headers: functionHeaders(input.token),
      body: form,
      signal: input.signal,
    });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return;
    throw new ApiError("network", "network error", 0);
  }
  if (res.status === 401) throw new ApiError("unauthorized", "session expired", 401);
  if (!res.ok || !res.body) {
    const payload = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(payload?.error?.code ?? "unknown", payload?.error?.message ?? res.statusText, res.status);
  }
  for await (const ev of parseSse(res.body)) {
    const te = toTurnEvent(ev);
    if (te) yield te;
  }
}
