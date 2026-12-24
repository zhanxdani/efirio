// The day's three stories (pocket Efi §5, prototype screens 5–6): a view of the task scene over the front camera. The
// phrase stands — nothing follows the voice, so the voice session stays off and only the recording opens a microphone.
// Hold the button or tap it twice; the ring is 15 seconds. Each story is marked shot when it is recorded.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { SwitchCamera, X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import type { Scene } from "../../types/db";
import { startCamera, stopCamera, useCamera } from "../camera/camera";
import { markStoryShot, useContent } from "../content/store";
import { setLeaveGuard, useStage } from "../stage/store";
import { mmss } from "../studio/PrompterView";
import { openMic } from "../voice/audio";
import { session } from "../voice/controller";
import { recordBlock, saveVideo, STORY_MAX_MS, TakeRecorder, useWakeLock, videoFileName } from "./recorder";
import type { Take } from "./recorder";
import { usePocket } from "./store";
import { storyPress } from "./storyButton";
import type { PressState } from "./storyButton";
import { useTakeUrl } from "./TakeSavedView";
import { useRecorderGuard } from "./useRecorderGuard";

type RecState = "idle" | "recording" | "saved";
const IDLE_PRESS: PressState = { down: null, recording: false };

function Preview({ take }: { take: Take }) {
  const url = useTakeUrl(take);
  return <div className="rec-thumb">{url && <video data-testid="take-preview" src={url} controls playsInline preload="metadata" />}</div>;
}

export function StoryRecorder() {
  const { t } = useTranslation();
  const stories = useContent((s) => s.today?.stories ?? []);
  const [currentId, setCurrentId] = useState<number | null>(() => stories.find((x) => x.status !== "shot")?.id ?? null);
  const [state, setState] = useState<RecState>("idle");
  const [take, setTake] = useState<Take | null>(null);
  const [savedOnce, setSavedOnce] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [noCamera, setNoCamera] = useState(false);
  const [noShare, setNoShare] = useState(false);
  const [micOff, setMicOff] = useState(false);
  const facing = useCamera((s) => s.facing);
  const stream = useCamera((s) => s.stream);
  const video = useRef<HTMLVideoElement>(null);

  const index = stories.findIndex((x) => x.id === currentId);
  const cur = index >= 0 ? stories[index]! : null;
  const total = stories.length;
  const nextIndex = stories.findIndex((x, i) => i > index && x.status !== "shot");

  const rec = useRef<TakeRecorder | null>(null);
  const press = useRef<PressState>(IDLE_PRESS);
  const mic = useRef<MediaStream | null>(null);
  const allow = useRef(false);
  const curRef = useRef(cur);
  curRef.current = cur;
  const takeRef = useRef<Take | null>(null);
  takeRef.current = take;
  const savedRef = useRef(false);
  savedRef.current = savedOnce;

  useWakeLock(true);

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);

  // Nothing left to shoot (all three are shot elsewhere): back to the task card.
  useEffect(() => {
    if (!cur) useStage.getState().setPocketView("card");
  }, [cur]);

  const landed = (got: Take | null) => {
    usePocket.getState().setRecording(false);
    if (!got) return setState("idle");
    const story = curRef.current;
    if (story && story.status !== "shot") void markStoryShot(story.id).catch(() => {});
    setTake(got);
    setSavedOnce(false);
    setNotes([]);
    setState("saved");
  };
  const landedRef = useRef(landed);
  landedRef.current = landed;

  const stop = async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    press.current = IDLE_PRESS;
    landedRef.current(await r.stop());
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;

  const start = (): boolean => {
    const video = useCamera.getState().stream;
    if (rec.current || !curRef.current || !video) return false;
    const r = new TakeRecorder({
      video,
      audio: mic.current,
      maxMs: STORY_MAX_MS,
      onAutoStop: (got) => {
        if (rec.current !== r) return;
        rec.current = null;
        press.current = IDLE_PRESS;
        landedRef.current(got);
      },
    });
    if (!r.start()) return false;
    rec.current = r;
    usePocket.getState().setRecording(true);
    setState("recording");
    return true;
  };

  const onPress = (ev: "down" | "up") => {
    const r = storyPress(press.current, ev, Date.now());
    press.current = r.state;
    if (r.action === "start" && !start()) press.current = IDLE_PRESS;
    if (r.action === "stop") void stop();
  };

  const save = async (): Promise<boolean> => {
    const tk = takeRef.current;
    if (!tk) return false;
    const r = await saveVideo(tk, videoFileName("story", "", index + 1, tk.ext));
    if (r === "shared" || r === "downloaded") {
      setSavedOnce(true);
      setNotes([...(r === "downloaded" ? ["recorder.downloaded"] : []), ...(tk.ext === "webm" ? ["recorder.webm"] : [])]);
      return true;
    }
    if (r === "failed") setNotes(["recorder.save_failed"]);
    return false;
  };
  const guard = useRecorderGuard(state === "recording" || (take !== null && !savedOnce), save);

  const fresh = () => {
    setTake(null);
    setSavedOnce(false);
    setNotes([]);
    setState("idle");
  };
  const goNext = () => guard.confirm(() => {
    const next = stories[nextIndex];
    if (next) setCurrentId(next.id);
    fresh();
  });
  const finish = () => guard.confirm(() => {
    usePocket.getState().finish("stories", Date.now());
    useStage.getState().setPocketView("done");
  });
  const exit = () => {
    if (state === "recording") return void stop(); // the take is kept; ✕ again asks about it
    guard.confirm(() => useStage.getState().setPocketView("card"));
  };
  const flip = () => {
    // not before the camera is on: a start during a start answers false, which would read as «no camera»
    if (state !== "idle" || !useCamera.getState().stream) return;
    const prev = useCamera.getState().facing;
    void startCamera(prev === "user" ? "environment" : "user").then((ok) => {
      if (!ok) void startCamera(prev).then((back) => back || setNoCamera(true));
    });
  };

  useEffect(() => {
    let alive = true;
    void (async () => {
      // On an iPhone the voice session's microphone and this one would silence each other: the session pauses first
      // (before the camera starts: a pausing session turns the camera off).
      if (session.active) await session.pause();
      if (!alive) return;
      if (recordBlock() === "telegram") {
        setNoShare(true); // a take could not be kept (F-4c): the camera is not even started
        return setNoCamera(true);
      }
      const ok = recordBlock() === null && (await startCamera("user"));
      if (!alive) return;
      if (!ok) return setNoCamera(true);
      try {
        const m = await openMic();
        if (alive) mic.current = m;
        else m.getTracks().forEach((tr) => tr.stop());
      } catch {
        if (alive) setMicOff(true); // the story is recorded without sound
      }
    })();
    const onHidden = () => {
      if (document.visibilityState === "hidden" && rec.current) void stopRef.current();
    };
    document.addEventListener("visibilitychange", onHidden);
    setLeaveGuard((next: Scene) => {
      if (allow.current) return true;
      const recording = rec.current !== null;
      if (recording) void stopRef.current();
      if (!recording && !(takeRef.current && !savedRef.current)) return true;
      guard.confirm(() => {
        allow.current = true;
        useStage.getState().setScene(next);
      });
      return false;
    });
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onHidden);
      setLeaveGuard(null);
      const r = rec.current;
      rec.current = null;
      void r?.stop();
      mic.current?.getTracks().forEach((tr) => tr.stop());
      mic.current = null;
      stopCamera();
      usePocket.getState().setRecording(false);
      usePocket.getState().setFrom(null);
    };
  }, []); // once per visit; the handlers are read through refs

  if (!cur) return null;
  const segs = stories.map((x, i) => (x.status === "shot" || (i === index && state === "saved") ? "done" : i === index ? "current" : "todo"));
  const segments = (
    <div className="rec-segs" aria-hidden="true">
      {segs.map((s, i) => <i key={stories[i]!.id} data-testid="story-seg" data-state={s} />)}
    </div>
  );
  const close = <button type="button" className="rec-x" aria-label={t("recorder.exit")} onClick={exit}><X size={20} aria-hidden="true" /></button>;
  const hint = noShare ? t("stories_rec.no_share_tg") : noCamera ? t("stories_rec.no_camera") : micOff ? t("stories_rec.mic_blocked") : t("stories_rec.hint");

  return (
    <div className="rec" data-testid="story-recorder" aria-label={t("stories_rec.title")}>
      <video ref={video} className="rec-feed" autoPlay muted playsInline style={{ transform: facing === "user" ? "scaleX(-1)" : "" }} />
      {state === "saved" && take ? (
        <div className="rec-saved" data-testid="story-saved">
          <div className="rec-row justify-end">{close}</div>
          {segments}
          <p className="mt-5 text-[12px] tracking-[.14em] uppercase font-bold text-accent">
            {t("stories_rec.saved_title", { n: index + 1, total, time: mmss(take.ms) })}
          </p>
          <Preview take={take} />
          <div className="flex flex-col gap-2 mt-4">
            {nextIndex >= 0
              ? <Button onClick={goNext}>{t("stories_rec.next", { n: nextIndex + 1, total })}</Button>
              : <Button onClick={finish}>{t("stories_rec.done")}</Button>}
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => void save()}>{t("stories_rec.photos")}</Button>
              <Button variant="secondary" className="flex-1" onClick={() => void save()}>{t("stories_rec.instagram")}</Button>
            </div>
            <button type="button" className="rec-link" onClick={() => guard.confirm(fresh)}>{t("stories_rec.retake")}</button>
            {notes.map((k) => <p key={k} className="t-small text-s-ink-2 text-center" role="status">{t(k)}</p>)}
          </div>
        </div>
      ) : (
        <>
          <div className="rec-top">
            {segments}
            <div className="rec-row">
              <span className="rec-chip">{t("stories_rec.label", { n: index + 1, total })}</span>
              <span className="flex-1" />
              {close}
            </div>
          </div>
          <div className="rec-text">
            {cur.show && <span className="rec-show">{t("studio.in_frame", { show: cur.show })}</span>}
            <span className="rec-say rec-say-all">{cur.text}</span>
          </div>
          <div className="rec-bot">
            <p className="rec-hint"><span role="status">{hint}</span></p>
            <span className="rec-round-gap" />
            <button
              type="button"
              className="rec-shutter rec-hold"
              data-testid="story-shutter"
              data-state={state}
              disabled={noCamera || (state === "idle" && !stream)} // no camera yet: a press would record nothing
              aria-label={t(state === "recording" ? "stories_rec.stop" : "stories_rec.record")}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture?.(e.pointerId);
                onPress("down");
              }}
              onPointerUp={() => onPress("up")}
              onPointerCancel={() => onPress("up")}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
                  e.preventDefault();
                  onPress("down");
                }
              }}
              onKeyUp={(e) => {
                if (e.key === "Enter" || e.key === " ") onPress("up");
              }}
            >
              {state === "recording" && (
                <svg className="rec-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" /></svg>
              )}
              <i aria-hidden="true" />
            </button>
            {state === "idle" && !noCamera
              ? <button type="button" className="rec-round" aria-label={t("recorder.flip")} disabled={!stream} onClick={flip}><SwitchCamera size={22} aria-hidden="true" /></button>
              : <span className="rec-round-gap" />}
          </div>
        </>
      )}
      {guard.dialog}
    </div>
  );
}
