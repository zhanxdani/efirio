// The phone recorder (pocket Efi §4, prototype screens 2–3): the shoot scene on a phone, full screen. The camera fills
// the screen, the prompter stands at the top by the lens and follows the voice as in the laptop studio; the take is
// recorded in Lefiria and stays on the phone — it is shared or downloaded, never uploaded.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, SwitchCamera, X } from "lucide-react";
import i18n from "../../i18n";
import { startCamera, stopCamera, useCamera } from "../camera/camera";
import { fetchScript, useContent } from "../content/store";
import { registerTaskStarter, setLeaveGuard, useStage } from "../stage/store";
import { micSettled, queueMic, syncMic } from "../studio/lifecycle";
import { currentStep, heldStep } from "../studio/prompter";
import { mmss } from "../studio/PrompterView";
import { useStudio } from "../studio/store";
import { useStudioLoop } from "../studio/useStudioLoop";
import { micStream, setWalkie, useVoice } from "../voice/controller";
import { REEL_MAX_MS, saveVideo, TakeRecorder, useWakeLock, videoFileName } from "./recorder";
import type { Take } from "./recorder";
import type { Scene } from "../../types/db";
import { usePocket } from "./store";
import { TakeSavedView } from "./TakeSavedView";
import { useRecorderGuard } from "./useRecorderGuard";

type RecState = "idle" | "recording" | "saved";

// «Начать» on the reel task: the script of the card goes to the shoot scene, which on a phone is this screen.
registerTaskStarter("reel", (card) => {
  if (card.scriptId === undefined) return;
  const failed = () => useStage.getState().showToast(i18n.t("chat.error.unknown"));
  void fetchScript(card.scriptId).then((full) => {
    if (!full) return failed();
    useContent.getState().setScript(full);
    useStage.getState().setScene("shoot");
  }, failed);
});

/** The microphone listens only during a take: before it nothing is followed, after it the buttons decide (and the
 *  shoot voice limit is not spent while the blogger gets ready). */
const recorderWantsMic = (s: ReturnType<typeof useStudio.getState>) => s.open && s.settings.mic && usePocket.getState().recording;

/** The current step at the top: its in-frame line over its words, read words white, the current one underlined;
 *  about four lines show and the read ones go up. */
function PhonePrompter() {
  const { t } = useTranslation();
  const w = useStudio((s) => s.w);
  const word = useStudio((s) => s.p.word);
  const step = useStudio((s) => currentStep(s.p, s.w.stepStarts));
  const held = useStudio((s) => heldStep(s.p, s.w.stepStarts));
  const flow = useRef<HTMLSpanElement>(null);
  const start = w.stepStarts[step] ?? 0;
  const end = w.stepStarts[step + 1] ?? w.words.length;
  const show = w.shows[step] ?? "";

  useLayoutEffect(() => {
    const f = flow.current;
    if (!f) return;
    const target = f.querySelector<HTMLElement>(`[data-w="${Math.min(word, Math.max(start, end - 1))}"]`);
    const line = parseFloat(getComputedStyle(f).lineHeight) || 35;
    // the current word stays on the second line once the first is read
    f.style.transform = `translateY(${Math.min(0, Math.round(line - (target?.offsetTop ?? 0)))}px)`;
  }, [word, start, end]);

  const idx = Array.from({ length: Math.max(0, end - start) }, (_, i) => start + i);
  return (
    <>
      {show && <span className={`rec-show ${held === step ? "held" : ""}`}>{t("studio.in_frame", { show })}</span>}
      <span className="rec-say">
        <span className="rec-flow" ref={flow}>
          {idx.map((i) => (
            <span key={i}>
              <span data-testid="pw" data-w={i} className={i < word ? "r" : i === word ? "c" : undefined}>{w.words[i]}</span>
              {i < end - 1 ? " " : null}
            </span>
          ))}
        </span>
      </span>
    </>
  );
}

function Segments() {
  const steps = useStudio((s) => s.w.stepStarts);
  const step = useStudio((s) => currentStep(s.p, s.w.stepStarts));
  return (
    <div className="rec-segs" aria-hidden="true">
      {steps.map((_, k) => <i key={k} data-testid="step-seg" data-state={k < step ? "done" : k === step ? "current" : "todo"} />)}
    </div>
  );
}

function RecTimer({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  return <span className="rec-chip" role="timer"><i aria-hidden="true" />{mmss(now - since)}</span>;
}

export function PhoneRecorder({ walkie, onUnavailable }: { walkie: boolean; onUnavailable: () => void }) {
  const { t } = useTranslation();
  const [state, setState] = useState<RecState>("idle");
  const [take, setTake] = useState<Take | null>(null);
  const [savedOnce, setSavedOnce] = useState(false);
  const [savedAny, setSavedAny] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [since, setSince] = useState(0);
  const facing = useCamera((s) => s.facing);
  const stream = useCamera((s) => s.stream);
  const takeNo = useStudio((s) => s.take);
  const title = useStudio((s) => s.script?.title ?? "");
  const steps = useStudio((s) => s.w.stepStarts.length);
  const limited = useVoice((s) => s.shootLimited || s.onBreak);
  const micBlocked = useStudio((s) => s.micBlocked);
  const video = useRef<HTMLVideoElement>(null);

  // Refs for what the handlers of the store and the document read after the render.
  const rec = useRef<TakeRecorder | null>(null);
  const busy = useRef(false);
  const flipping = useRef(false);
  const allow = useRef(false);
  const takeRef = useRef<Take | null>(null);
  const savedRef = useRef(false);
  // Where the visit came from, read once: the cleanup clears the store's mark (and StrictMode's second mount runs
  // after such a cleanup), so «Готово» and ✕ must not read it again.
  const fromTask = useRef(usePocket.getState().from === "task");
  takeRef.current = take;
  savedRef.current = savedOnce;
  const walkieRef = useRef(walkie);
  walkieRef.current = walkie;
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;

  const dirty = state === "recording" || (take !== null && !savedOnce);

  useWakeLock(true);
  useStudioLoop();

  useEffect(() => {
    if (video.current) video.current.srcObject = stream;
  }, [stream]);

  /** The take has stopped (button, voice, three minutes, the background): keep it, or back to «ready» if too short. */
  const landed = (got: Take | null) => {
    usePocket.getState().setRecording(false);
    syncMic(recorderWantsMic);
    const st = useStudio.getState();
    if (!st.open) return;
    if (!got) {
      st.holdTake(Date.now());
      setState("idle");
      return;
    }
    if (st.phase !== "done") st.finishTake(Date.now()); // marks the script shot after the first take, as the studio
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
    landedRef.current(await r.stop());
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;

  const record = async () => {
    if (rec.current || busy.current || !useCamera.getState().stream) return; // the camera is not on yet
    busy.current = true;
    try {
      // The video's sound is the voice session's microphone (one capture: a second one silences the first on iPhone).
      usePocket.getState().setRecording(true);
      syncMic(recorderWantsMic);
      await micSettled();
      const video = useCamera.getState().stream;
      const r = video && useStudio.getState().open
        ? new TakeRecorder({
          video,
          audio: micStream(),
          maxMs: REEL_MAX_MS,
          onAutoStop: (got) => {
            if (rec.current !== r) return;
            rec.current = null;
            landedRef.current(got);
          },
        })
        : null;
      if (!r || !r.start()) {
        usePocket.getState().setRecording(false);
        syncMic(recorderWantsMic);
        return;
      }
      rec.current = r;
      useStudio.getState().startTake(Date.now());
      setSince(Date.now());
      setState("recording");
    } finally {
      busy.current = false;
    }
  };

  const save = async (): Promise<boolean> => {
    const tk = takeRef.current;
    if (!tk) return false;
    const r = await saveVideo(tk, videoFileName("reel", title, takeNo, tk.ext));
    if (r === "shared" || r === "downloaded") {
      setSavedOnce(true);
      setSavedAny(true);
      setNotes([...(r === "downloaded" ? ["recorder.downloaded"] : []), ...(tk.ext === "webm" ? ["recorder.webm"] : [])]);
      return true;
    }
    if (r === "failed") setNotes(["recorder.save_failed"]);
    return false;
  };
  const guard = useRecorderGuard(dirty, save);

  const leave = (scene: Scene) => {
    allow.current = true;
    useStage.getState().setScene(scene);
  };
  /** «Готово»: to «Дело сделано» when the reel came from the task, to today otherwise. */
  const done = () => {
    if (!fromTask.current) return leave("today");
    usePocket.getState().finish("reel", Date.now());
    leave("task");
    useStage.getState().setPocketView("done");
  };
  const exit = () => {
    if (state === "recording") return void stop(); // the take is kept; ✕ again asks about it
    if (savedOnce || (take === null && savedAny)) return done();
    guard.confirm(() => leave(fromTask.current ? "task" : "today"));
  };
  const again = () => guard.confirm(() => {
    const st = useStudio.getState();
    st.againTake(Date.now());
    st.holdTake(Date.now());
    setTake(null);
    setSavedOnce(false);
    setNotes([]);
    setState("idle");
  });
  const flip = async () => {
    // not before the camera is on: a start during a start answers false, which would read as «no camera»
    if (state !== "idle" || flipping.current || !useCamera.getState().stream) return;
    flipping.current = true;
    const prev = useCamera.getState().facing;
    const ok = await startCamera(prev === "user" ? "environment" : "user");
    if (!ok && !(await startCamera(prev))) unavailable.current();
    flipping.current = false;
  };
  const command = (name: "next" | "back") => useStudio.getState().command(name, Date.now());

  useEffect(() => {
    let alive = true;
    const script = useContent.getState().script;
    if (script) useStudio.getState().openFor(script, Date.now(), { check: false, hold: true });
    // Each visit asks for the microphone again: an old refusal must not leave every video silent.
    const st = useStudio.getState();
    if (!st.settings.mic || st.micBlocked) useStudio.setState({ settings: { ...st.settings, mic: true }, micBlocked: false });
    // The prompter needs every phrase: no walkie-talkie here (the profile's choice comes back on exit).
    queueMic(() => setWalkie(false));
    void startCamera("user").then((ok) => {
      if (!ok && alive) unavailable.current();
    });

    // The voice ended the take («снято», «дальше» on the last step, «стоп»), or the text ran out.
    const unStudio = useStudio.subscribe((s, prev) => {
      if (rec.current && ((s.phase === "done" && prev.phase !== "done") || (s.paused && !prev.paused))) void stopRef.current();
    });
    // Folded away while recording: the take stops and is kept; back in the app it is on «Дубль снят».
    const onHidden = () => {
      if (document.visibilityState === "hidden" && rec.current) void stopRef.current();
    };
    document.addEventListener("visibilitychange", onHidden);
    // A scene change (voice, a link) asks about an unsaved take first.
    setLeaveGuard((next) => {
      if (allow.current || next === "shoot") return true;
      const recording = rec.current !== null;
      if (recording) void stopRef.current();
      if (!recording && !(takeRef.current && !savedRef.current)) return true;
      guard.confirm(() => leave(next));
      return false;
    });

    return () => {
      alive = false;
      unStudio();
      document.removeEventListener("visibilitychange", onHidden);
      setLeaveGuard(null);
      const r = rec.current;
      rec.current = null;
      void r?.stop();
      usePocket.getState().setRecording(false);
      usePocket.getState().setFrom(null);
      useStudio.getState().close();
      syncMic(recorderWantsMic);
      stopCamera();
      const walkieBack = walkieRef.current;
      queueMic(() => setWalkie(walkieBack));
    };
  }, []); // once per visit; the handlers are read through refs

  const hint = micBlocked ? t("recorder.mic_blocked") : limited ? t("recorder.limit") : t("recorder.hint");

  return (
    <div className="rec" data-testid="phone-recorder" aria-label={t("recorder.title")}>
      <video ref={video} className="rec-feed" autoPlay muted playsInline style={{ transform: facing === "user" ? "scaleX(-1)" : "" }} />
      {state === "saved" && take ? (
        <TakeSavedView
          take={take}
          n={takeNo}
          steps={steps}
          savedOnce={savedOnce}
          notes={notes}
          onSave={() => void save()}
          onDone={done}
          onAgain={again}
          onExit={exit}
        />
      ) : (
        <>
          <div className="rec-top">
            <Segments />
            <div className="rec-row">
              {state === "recording" && <RecTimer since={since} />}
              <span className="rec-chip">{t("studio.take", { n: takeNo })}</span>
              <span className="flex-1" />
              <button type="button" className="rec-x" aria-label={t("recorder.exit")} onClick={exit}><X size={20} aria-hidden="true" /></button>
            </div>
          </div>
          <button type="button" className="rec-text" aria-label={t("recorder.next")} onClick={() => command("next")}>
            <PhonePrompter />
          </button>
          <div className="rec-bot">
            <p className="rec-hint"><span role="status">{hint}</span></p>
            {state === "recording"
              ? <button type="button" className="rec-round" aria-label={t("recorder.back")} onClick={() => command("back")}><ChevronLeft size={24} aria-hidden="true" /></button>
              : <span className="rec-round-gap" />}
            <button
              type="button"
              className="rec-shutter"
              data-state={state}
              disabled={state === "idle" && !stream} // the camera is not on yet: a tap would record nothing
              aria-label={t(state === "recording" ? "recorder.stop" : "recorder.record")}
              onClick={() => void (state === "recording" ? stop() : record())}
            >
              <i aria-hidden="true" />
            </button>
            {state === "idle"
              ? <button type="button" className="rec-round" aria-label={t("recorder.flip")} disabled={!stream} onClick={() => void flip()}><SwitchCamera size={22} aria-hidden="true" /></button>
              : <span className="rec-round-gap" />}
          </div>
        </>
      )}
      {guard.dialog}
    </div>
  );
}
