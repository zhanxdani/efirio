// The big prompter (design §2, §3a): the whole script in one flow, the current word on the reading line at 38 %,
// read words white, the rest dim; each step shows its label and the in-frame line, which the text does not follow.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useVoice } from "../voice/controller";
import { currentStep, heldStep, HANGOVER_S } from "./prompter";
import { useStudio } from "./store";

/** The reading line, as a share of the prompter's height. */
export const READ_LINE = 0.38;

export const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function TakeTimer() {
  const started = useStudio((s) => s.takeStartedAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  return <span className="studio-timer tnum">{mmss(now - started)}</span>;
}

function StatusLine() {
  const { t } = useTranslation();
  const paused = useStudio((s) => s.paused);
  const mic = useStudio((s) => s.settings.mic);
  const blocked = useStudio((s) => s.micBlocked);
  const moving = useStudio((s) => !s.paused && s.p.quietS < HANGOVER_S);
  const limited = useVoice((s) => s.shootLimited);
  const onBreak = useVoice((s) => s.onBreak);
  const text = paused ? t("studio.status_pause")
    : blocked ? t("studio.status_mic_blocked")
    : !mic ? t("studio.status_mic_off")
    : onBreak ? t("studio.status_break")
    : limited ? t("studio.status_limit")
    : t("studio.status_listen");
  return (
    <div className="studio-foot">
      <span className={`studio-dot ${moving ? "on" : ""}`} aria-hidden="true" />
      <span className="studio-status" role="status">{text}</span>
      <span className="studio-hint">{t("studio.efi_quiet")}</span>
      <span className="studio-hint studio-keys">{t("studio.keys")}</span>
    </div>
  );
}

export function PrompterView() {
  const { t } = useTranslation();
  const title = useStudio((s) => s.script?.title ?? "");
  const w = useStudio((s) => s.w);
  const word = useStudio((s) => s.p.word);
  const step = useStudio((s) => currentStep(s.p, s.w.stepStarts));
  const held = useStudio((s) => heldStep(s.p, s.w.stepStarts));
  const box = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(0);
  const total = w.words.length;

  // The font follows the window width: the flow is measured again when the prompter changes size.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize((n) => n + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    const b = box.current;
    const f = flow.current;
    if (!b || !f) return;
    const target = held >= 0
      ? f.querySelector<HTMLElement>(`[data-show="${held}"]`)
      : f.querySelector<HTMLElement>(`[data-w="${Math.min(word, Math.max(0, total - 1))}"]`);
    if (!target) return;
    const y = b.clientHeight * READ_LINE - (target.offsetTop + target.offsetHeight / 2);
    f.style.transform = `translateY(${Math.round(y)}px)`;
  }, [word, held, total, w, size]);

  const steps = w.stepStarts.map((start, k) => {
    const end = w.stepStarts[k + 1] ?? total;
    const label = w.labels[k] ?? "";
    const show = w.shows[k] ?? "";
    const idx = Array.from({ length: end - start }, (_, i) => start + i);
    return (
      <div className="studio-step" key={k}>
        <p className="studio-lbl">{label.toLocaleUpperCase("ru")}</p>
        {show && <p className={`studio-show ${held === k ? "held" : ""}`} data-show={k}>{t("studio.in_frame", { show })}</p>}
        {idx.length > 0 && (
          <p className="studio-words">
            {idx.map((i) => (
              <span key={i}>
                <span data-testid="pw" data-w={i} className={i < word ? "read" : i === word ? "current" : undefined}>{w.words[i]}</span>
                {i < end - 1 ? " " : null}
              </span>
            ))}
          </p>
        )}
      </div>
    );
  });

  return (
    <div className="studio-card">
      <div className="studio-segs" role="progressbar" aria-label={t("studio.steps")} aria-valuemin={1} aria-valuemax={w.stepStarts.length} aria-valuenow={step + 1}>
        {w.stepStarts.map((_, k) => (
          <i key={k} data-testid="step-seg" data-state={k < step ? "done" : k === step ? "current" : "todo"} />
        ))}
      </div>
      <div className="studio-meta">
        <span className="studio-name">«{title}»</span>
        <TakeTimer />
      </div>
      <div className="studio-prompt" ref={box}>
        <span className="studio-readline" aria-hidden="true" />
        <div className="studio-flow" ref={flow}>{steps}</div>
      </div>
      <StatusLine />
    </div>
  );
}
