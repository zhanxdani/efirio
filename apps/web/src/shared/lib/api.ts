// Calls to our Edge Functions (SPEC §9).
import { functionHeaders, functionsUrl } from "./supabase";
import { parseSse, type SseEvent } from "./sse";
import type { FrameCheck } from "../../types/db";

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
/** F-4a: inside Telegram the Mini App's signed launch data is the proof; the server checks the signature. */
export const authTelegram = (initData: string) => postJson<{ session: Session }>("auth-telegram", { init_data: initData });

export type TurnEvent =
  | { type: "transcript"; data: { text: string } }
  | { type: "command"; data: { name: ShootCommand } }
  /** The phrase was found in the script (laptop studio): the word the blogger is reading now. */
  | { type: "position"; data: { word: number } }
  | { type: "scene"; data: { scene: string; data: Record<string, unknown> } }
  | { type: "say"; data: { id: string | null; seq: number; text: string } }
  | { type: "status"; data: { text: string } }
  | { type: "toast"; data: { key: string; params?: Record<string, string | number> } }
  | { type: "tag"; data: { label: string } }
  | { type: "error"; data: { code: string; until?: string; message?: string } }
  /** An idea turn (pocket Efi): what went into the box; duplicate when the same idea was already there. */
  | { type: "idea"; data: { id: number; text: string; duplicate: boolean } }
  | { type: "done"; data: { message_id: number | null; timings: Record<string, number>; voice_seconds_left: number } };

export type ShootCommand = "next" | "back" | "stop" | "shot" | "again";

export interface TurnInput {
  /** Typed text, or `audio` (WAV 16 kHz mono) for a spoken turn. */
  text?: string;
  audio?: Blob;
  /** The current camera frame (JPEG), only while the camera is on (F-24). */
  frame?: Blob | null;
  /** A turn without a phrase (§9.3): job_done when a background script is ready (§7.5). */
  event?: { event: string; job_id?: number; voice?: boolean };
  /** mode=shoot (F-43): only the teleprompter commands; script_id is marked shot on «снято». */
  mode?: "talk" | "shoot";
  scriptId?: number | null;
  /** The word the laptop prompter shows (mode=shoot): the server aligns the phrase near it. */
  pos?: number | null;
  /** «Идея в копилку»: the phrase is saved as an idea, without a conversation turn. */
  idea?: boolean;
  scene: string | null;
  token: string;
  signal?: AbortSignal;
}

function toTurnEvent(ev: SseEvent): TurnEvent | null {
  switch (ev.type) {
    case "transcript": case "command": case "position": case "scene": case "say": case "status": case "toast": case "tag": case "error": case "idea": case "done":
      return ev as TurnEvent;
    default:
      return null;
  }
}

/** One turn, typed or spoken: the answer arrives as events (SPEC §9.3). */
export async function* voiceTurn(input: TurnInput): AsyncGenerator<TurnEvent> {
  const form = new FormData();
  if (input.event) form.set("event", JSON.stringify(input.event));
  else if (input.audio) form.set("audio", input.audio, "turn.wav");
  else form.set("text", input.text ?? "");
  if (input.frame) form.set("frame", input.frame, "frame.jpg");
  if (input.mode === "shoot") {
    form.set("mode", "shoot");
    if (input.scriptId) form.set("script_id", String(input.scriptId));
    if (input.pos !== undefined && input.pos !== null) form.set("pos", String(input.pos));
  }
  if (input.idea) form.set("idea", "1");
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

/** Boots voice-turn and tts when the wave is pressed, so the first phrase does not pay for a cold start (N-1).
 *  Free: session_start runs no model, warm speaks nothing. Errors are ignored. */
export function warmUp(token: string | null): void {
  const opts = { method: "POST", headers: { ...functionHeaders(token ?? undefined), "Content-Type": "application/json" } };
  void fetch(functionsUrl("tts"), { ...opts, body: JSON.stringify({ warm: true }) }).catch(() => {});
  if (token) void fetch(functionsUrl("voice-turn"), { ...opts, body: JSON.stringify({ event: "session_start" }) }).catch(() => {});
}

/** The audio of one queued sentence (SPEC §9.4). */
export async function fetchTts(id: string, token: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(functionsUrl("tts"), {
      method: "POST",
      headers: { ...functionHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
      signal,
    });
  } catch {
    throw new ApiError("network", "network error", 0);
  }
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(payload?.error?.code ?? "tts_failed", payload?.error?.message ?? res.statusText, res.status);
  }
  return res.arrayBuffer();
}

/** Manual actions that need the server (SPEC §9.5): the ration ones in stage 2. */
export async function appAction<T>(action: string, payload: Record<string, unknown>, token: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(functionsUrl("app-actions"), {
      method: "POST",
      headers: { ...functionHeaders(token), "Content-Type": "application/json" },
      body: JSON.stringify({ action, payload }),
    });
  } catch {
    throw new ApiError("network", "network error", 0);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { code?: string; message?: string } }) | null;
  if (!res.ok || !body) throw new ApiError(body?.error?.code ?? "unknown", body?.error?.message ?? res.statusText, res.status);
  return body;
}

/** location_save (F-40): the frame goes as multipart, the only non-JSON action. */
export async function saveLocationAction<T>(name: string, frame: Blob, token: string): Promise<T> {
  const form = new FormData();
  form.set("action", "location_save");
  form.set("name", name);
  form.set("frame", frame, "frame.jpg");
  let res: Response;
  try {
    res = await fetch(functionsUrl("app-actions"), { method: "POST", headers: functionHeaders(token), body: form });
  } catch {
    throw new ApiError("network", "network error", 0);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { code?: string; message?: string } }) | null;
  if (!res.ok || !body) throw new ApiError(body?.error?.code ?? "unknown", body?.error?.message ?? res.statusText, res.status);
  return body;
}

/** frame_check (laptop studio, «Проверь кадр»): one frame as multipart, the answer is the check. */
export async function frameCheckAction(frame: Blob, token: string | null): Promise<FrameCheck> {
  const form = new FormData();
  form.set("action", "frame_check");
  form.set("frame", frame, "frame.jpg");
  let res: Response;
  try {
    res = await fetch(functionsUrl("app-actions"), { method: "POST", headers: functionHeaders(token ?? undefined), body: form });
  } catch {
    throw new ApiError("network", "network error", 0);
  }
  const body = (await res.json().catch(() => null)) as { check?: FrameCheck; error?: { code?: string; message?: string } } | null;
  if (!res.ok || !body?.check) throw new ApiError(body?.error?.code ?? "unknown", body?.error?.message ?? res.statusText, res.status);
  return body.check;
}

/** place_check and food_photo (pocket Efi): one rear-camera frame as multipart; errors come back as ApiError
 *  (food_photo answers 422 not_food when there is no food in the frame). */
export async function photoAction<T>(action: "place_check" | "food_photo", frame: Blob, token: string | null): Promise<T> {
  const form = new FormData();
  form.set("action", action);
  form.set("frame", frame, "frame.jpg");
  let res: Response;
  try {
    res = await fetch(functionsUrl("app-actions"), { method: "POST", headers: functionHeaders(token ?? undefined), body: form });
  } catch {
    throw new ApiError("network", "network error", 0);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: { code?: string; message?: string } }) | null;
  if (!res.ok || !body) throw new ApiError(body?.error?.code ?? "unknown", body?.error?.message ?? res.statusText, res.status);
  return body;
}
