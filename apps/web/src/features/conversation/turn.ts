// One turn, typed or spoken (SPEC §7.1, §9.3): sends it to voice-turn and plays the answer events into the chat,
// the stage and the camera. Voice sentences go to the speech player; the subtitle then follows the voice.
import type { TFunction } from "i18next";
import { ApiError, voiceTurn, type ShootCommand } from "../../shared/lib/api";
import { supabase } from "../../shared/lib/supabase";
import { isScene, readContentScene, readRationScene, readResearchScene } from "../../types/db";
import { useResearch } from "../research/store";
import { markShot, useContent } from "../content/store";
import { useRation } from "../ration/store";
import { startCamera, useCamera } from "../camera/camera";
import { useStage } from "../stage/store";
import type { Say } from "../voice/player";
import { useChat } from "./store";

export interface TurnRequest {
  text?: string;
  audio?: Blob;
  frame?: Blob | null;
  /** job_done and other phrase-less turns (§7.5). */
  event?: { event: string; job_id?: number; voice?: boolean };
  /** The teleprompter is open: only commands are recognized, the model is not called (F-43). */
  mode?: "talk" | "shoot";
  scriptId?: number | null;
  /** Laptop studio: the word the prompter shows; a `position` answer goes to onPosition. */
  pos?: number | null;
  onPosition?: (word: number) => void;
  /** Laptop studio: takes a teleprompter command; true means it was handled and the phone prompter stays. */
  onCommand?: (name: ShootCommand) => boolean;
  signal?: AbortSignal;
  /** Spoken answers: every `say` goes here. Return true when the player will show the subtitle itself. */
  onSay?: (say: Say) => boolean;
  /** «Идея в копилку» (pocket Efi §6): the phrase goes to the idea bank as said; no conversation, nothing in the chat,
   *  errors only in the outcome (the idea screen says them). */
  idea?: boolean;
}

export interface TurnOutcome {
  ok: boolean;
  /** The voice limit is used up (F-57): the wave goes to `limit`. */
  limit: boolean;
  /** The session must end (signed out). */
  unauthorized: boolean;
  /** The shoot voice limit is used up (20 min a day): prompter commands go on by keys. */
  shootLimit: boolean;
  /** An idea turn: what went into the bank. */
  idea: { id: number; text: string; duplicate: boolean } | null;
  /** The last error code of the turn (`network` or `unknown` when it did not get through). */
  error: string | null;
}

const SILENT_ERRORS = new Set(["empty", "not_ready"]);

export async function runTurn(req: TurnRequest, t: TFunction): Promise<TurnOutcome> {
  const chat = useChat.getState();
  const stage = useStage.getState();
  const out: TurnOutcome = { ok: false, limit: false, unauthorized: false, shootLimit: false, idea: null, error: null };
  const voice = !!req.audio;
  const shoot = req.mode === "shoot";
  const idea = req.idea === true;
  if (!voice && !req.event && !idea) chat.addUser(req.text ?? "");
  chat.setBusy(true);
  useCamera.getState().setTag(null);
  let assistantId: string | null = null;
  const assistant = () => (assistantId ??= useChat.getState().startAssistant());

  try {
    const { data } = await supabase().auth.getSession(); // refreshes an expired token
    const token = data.session?.access_token;
    if (!token) throw new ApiError("unauthorized", "no session", 401);

    for await (const ev of voiceTurn({
      text: req.text, audio: req.audio, frame: req.frame, event: req.event, mode: req.mode, scriptId: req.scriptId,
      pos: req.pos, scene: stage.scene, token, signal: req.signal, idea: idea || undefined,
    })) {
      switch (ev.type) {
        case "command": {
          // The laptop studio runs its own prompter.
          if (req.onCommand?.(ev.data.name)) break;
          // Teleprompter by voice (F-42): «дальше», «назад», «заново», «снято», «стоп».
          const c = useContent.getState();
          if (ev.data.name === "next") c.goStep(1);
          else if (ev.data.name === "back") c.goStep(-1);
          else if (ev.data.name === "again") c.goStep(-c.step);
          else if (ev.data.name === "shot" && c.script) {
            c.setScript({ ...c.script, status: "shot" });
            void markShot(c.script.id).catch(() => {});
          } else if (ev.data.name === "stop") useStage.getState().setScene("today");
          break;
        }
        case "position":
          req.onPosition?.(ev.data.word);
          break;
        case "idea":
          out.idea = ev.data;
          break;
        case "transcript":
          if (ev.data.text.trim().length >= 2) useChat.getState().addUser(ev.data.text);
          break;
        case "scene":
          if (isScene(ev.data.scene)) {
            // The ration scene comes with its data and, for «сколько можно», the server's count (§10.2).
            if (ev.data.scene === "ration") {
              const r = readRationScene(ev.data.data);
              if (r) useRation.getState().set(r.ration, r.allowance);
            }
            if (ev.data.scene === "research") {
              const r = readResearchScene(ev.data.data);
              if (r) useResearch.getState().set(r);
            }
            // While shooting, the news of a background job (§7.5) brings its data and leaves the prompter in place.
            const keep = !!req.event && useStage.getState().scene === "shoot";
            const content = readContentScene(ev.data.scene, ev.data.data);
            if (content) {
              const c = useContent.getState();
              if ("today" in content) c.setToday(content.today);
              if ("scripts" in content) c.setScripts(content.scripts);
              if ("script" in content && !keep) c.setScript(content.script);
              if ("locations" in content) c.setLocations(content.locations);
            }
            if (keep) break;
            useStage.getState().setScene(ev.data.scene);
            useStage.getState().setChatOpen(false);
            // «посмотри на меня» (F-23): the camera scene means the camera.
            if (ev.data.scene === "camera") void startCamera();
          }
          break;
        case "tag":
          useCamera.getState().setTag(ev.data.label);
          if (useCamera.getState().on) useStage.getState().setScene("camera");
          break;
        case "say": {
          const id = assistant();
          const playerShows = req.onSay?.(ev.data) ?? false;
          useChat.getState().appendAssistant(id, ev.data.text, !playerShows);
          break;
        }
        case "toast":
          useStage.getState().showToast(t(`toast.${ev.data.key}`, { ...(ev.data.params ?? {}), defaultValue: t("chat.error.unknown") }));
          break;
        case "error":
          out.error = ev.data.code;
          if (ev.data.code === "cap_reached" || ev.data.code === "paused") {
            // The «Перерыв» screen is the answer: close the chat sheet so it is seen.
            useStage.getState().setPause(ev.data.code === "paused" ? { kind: "paused" } : { kind: "cap", until: ev.data.until ?? null });
            useStage.getState().setChatOpen(false);
            out.limit = true;
          } else if (ev.data.code === "limit_shoot") {
            // Not a conversation error: the studio says so once and the keys keep working.
            out.shootLimit = true;
          } else if (ev.data.code === "limit_voice") {
            out.limit = true;
            if (!idea) useChat.getState().addError(t("chat.error.limit_voice"));
          } else if (idea) {
            // the idea screen says it under its circle
          } else if (ev.data.code === "stt_failed" && voice) {
            useStage.getState().showToast(t("toast.stt_failed"));
          } else if (!((voice || req.event) && SILENT_ERRORS.has(ev.data.code))) {
            const key = `chat.error.${ev.data.code}`;
            useChat.getState().addError(t(key, { defaultValue: t("chat.error.unknown") }));
          }
          break;
        case "done":
          out.ok = true;
          // A turn went through: whatever break was shown is over (cap raised, /resume_all).
          if (useStage.getState().pause) useStage.getState().setPause(null);
          if (voice && ev.data.voice_seconds_left <= 0) {
            if (shoot) out.shootLimit = true;
            else out.limit = true;
          }
          break;
        default:
          break;
      }
    }
  } catch (e) {
    if (e instanceof ApiError && e.code === "unauthorized") out.unauthorized = true;
    else if (!(e instanceof DOMException && e.name === "AbortError") && !req.signal?.aborted) {
      const network = e instanceof ApiError && e.code === "network";
      out.error = network ? "network" : "unknown";
      if (!idea) useChat.getState().addError(t(network ? "chat.error.network" : "chat.error.unknown"));
    }
  } finally {
    if (assistantId) useChat.getState().finishAssistant(assistantId);
    useChat.getState().setBusy(false);
  }
  return out;
}
