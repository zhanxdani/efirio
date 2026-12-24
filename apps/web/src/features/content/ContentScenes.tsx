// Scenes of stage 3 (SPEC §11.4): today, scripts, script, locations, shoot. Inside the 9:16 card, one main
// action each; the data comes from the server (scene events) or from RLS reads (store.ts).
import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, MapPin } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import type { ScriptCard, TopicColor } from "../../types/db";
import { captureFrame, useCamera } from "../camera/camera";
import { useStage } from "../stage/store";
import { DESKTOP_QUERY, useMediaQuery } from "../../app/useMediaQuery";
import { inTelegram } from "../../shared/lib/telegram";
import { PlaceView } from "../pocket/PlaceView";
import { IdeasBlock } from "./IdeasBlock";
import {
  fetchScript,
  markShot,
  prepareTopics,
  refreshContent,
  reviseScript,
  saveLocation,
  sendToTelegram,
  stepsOf,
  useContent,
} from "./store";

/** Topic mark (§11.7): a vertical 14×24 card. A — accent fill, B — solid white, C — 2 px outline. */
export function TopicMark({ color, onPanel = false }: { color: TopicColor; onPanel?: boolean }) {
  const cls = color === "a"
    ? `bg-accent ${onPanel ? "ring-[1.5px] ring-inset ring-ink" : ""}`
    : color === "b"
    ? (onPanel ? "bg-ink" : "bg-s-ink")
    : (onPanel ? "ring-2 ring-inset ring-ink" : "ring-2 ring-inset ring-s-ink");
  return <i className={`inline-block w-[14px] h-6 rounded-[4px] shrink-0 ${cls}`} aria-hidden="true" data-topic={color} />;
}

function Writing({ n }: { n: number }) {
  const { t } = useTranslation();
  if (!n) return null;
  return (
    <li className="flex items-center gap-3 py-3 border-b border-stage-line t-small text-s-ink-2" data-testid="writing">
      <i className="w-2 h-2 rounded-full bg-accent live-dot" aria-hidden="true" />
      {t("content.writing", { count: n })}
    </li>
  );
}

const statusKey = (s: ScriptCard["status"]) => `content.status.${s}`;

/** Opens the teleprompter on a script (F-42): reads it in full first. */
async function openShoot(id: number) {
  const s = await fetchScript(id);
  if (!s) return;
  useContent.getState().setScript(s);
  useStage.getState().setScene("shoot");
}

async function openScript(id: number) {
  const s = await fetchScript(id);
  if (!s) return;
  useContent.getState().setScript(s);
  useStage.getState().setScene("script");
}

function firstToShoot(cards: (ScriptCard | null)[]): ScriptCard | null {
  return cards.find((c): c is ScriptCard => !!c && c.status !== "shot" && c.status !== "writing" && c.status !== "failed") ?? null;
}

async function toTelegram(ids: number[], t: (k: string, o?: Record<string, unknown>) => string) {
  try {
    const n = await sendToTelegram(ids);
    useStage.getState().showToast(t("toast.telegram_sent", { n }));
    await refreshContent(["today", "scripts"]);
  } catch {
    useStage.getState().showToast(t("content.telegram_failed"));
  }
}

// --- today -------------------------------------------------------------------------------------------

export function TodayScene({ name }: { name: string }) {
  const { t } = useTranslation();
  const today = useContent((s) => s.today);
  const [busy, setBusy] = useState(false);

  const cards = today ? [...today.topics.map((x) => x.script), ...today.extra] : [];
  const next = firstToShoot(cards);
  const empty = !today || (today.topics.length === 0 && today.extra.length === 0);

  async function prepare() {
    setBusy(true);
    try {
      await prepareTopics();
    } catch {
      useStage.getState().showToast(t("content.prepare_failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-3 scene-in" aria-label={t("scene.today.title")} data-testid="scene-today">
      <h1 className="t-title">{name ? t("content.greeting", { name }) : t("scene.today.title")}</h1>
      {empty ? (
        <>
          <p className="t-body text-s-ink-2">{today?.writing ? t("content.topics_writing") : t("scene.today.empty")}</p>
          {!today?.writing && <Button onClick={() => void prepare()} disabled={busy} className="self-start">{t("content.prepare")}</Button>}
        </>
      ) : (
        <>
          <p className="t-body text-s-ink-2">
            {today!.topics.some((x) => x.source === "research") ? t("content.lead_research") : t("content.lead_niche")}
          </p>
          <ul className="flex flex-col">
            {today!.topics.map((topic) => (
              <li key={topic.id} className="grid grid-cols-[14px_minmax(0,1fr)] gap-x-[14px] py-3 border-b border-stage-line last:border-b-0" data-testid="topic">
                <span className="row-span-3 mt-0.5"><TopicMark color={topic.color} /></span>
                <h3 className="font-semibold text-[17px] leading-6">{topic.title}</h3>
                <p className="text-[15px] leading-[22px] text-s-ink-2">{topic.why}</p>
                {topic.script && (
                  <button type="button" onClick={() => void openScript(topic.script!.id)} className="justify-self-start mt-1.5 inline-flex items-center min-h-[28px] px-2.5 rounded-full bg-stage-2 text-left t-small text-s-ink-2 hover:text-s-ink hover:bg-stage-3">
                    {t("content.script_line", { sec: topic.script.duration_sec, status: t(statusKey(topic.script.status)) })}
                  </button>
                )}
              </li>
            ))}
            {today!.extra.map((s) => (
              <li key={s.id} className="py-3 border-b border-stage-line">
                <button type="button" onClick={() => void openScript(s.id)} className="text-left w-full min-h-[44px]">
                  <span className="block font-semibold">{s.title}</span>
                  <span className="t-small text-s-ink-3">{t("content.script_line", { sec: s.duration_sec, status: t(statusKey(s.status)) })}</span>
                </button>
              </li>
            ))}
            <Writing n={today!.writing} />
          </ul>
          {next && <Button onClick={() => void openShoot(next.id)} className="self-start mt-2">{t("content.start_shoot")}</Button>}
        </>
      )}
    </section>
  );
}

// --- scripts -------------------------------------------------------------------------------------------

export function ScriptsScene() {
  const { t } = useTranslation();
  const view = useContent((s) => s.scripts);
  const cards = view?.scripts ?? [];
  const next = firstToShoot([...cards].reverse());
  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-3 scene-in" aria-label={t("scene.scripts.title")} data-testid="scene-scripts">
      <h1 className="t-title">{view && view.ready ? t("content.ready", { count: view.ready }) : t("scene.scripts.title")}</h1>
      {cards.length === 0 && !view?.writing ? (
        <p className="t-body text-s-ink-2">{t("scene.scripts.empty")}</p>
      ) : (
        <>
          <p className="t-small text-s-ink-3">{t("content.tap_to_read")}</p>
          <ul className="flex flex-col">
            {cards.map((s) => (
              <li key={s.id} className="border-b border-stage-line" data-testid="script-row">
                <button type="button" onClick={() => void openScript(s.id)} className="flex items-center gap-3 w-full min-h-[56px] text-left py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-[17px] leading-6 truncate">{s.title}</span>
                    <span className="t-small text-s-ink-3">{t("content.script_line", { sec: s.duration_sec, status: t(statusKey(s.status)) })}</span>
                  </span>
                </button>
              </li>
            ))}
            <Writing n={view?.writing ?? 0} />
          </ul>
        </>
      )}
      <div className="flex flex-wrap gap-2 mt-2">
        {next && <Button onClick={() => void openShoot(next.id)}>{t("content.start_shoot")}</Button>}
        {cards.length > 0 && <Button variant="secondary" onClick={() => void toTelegram([], t)}>{t("content.to_telegram")}</Button>}
      </div>
      <IdeasBlock />
    </section>
  );
}

// --- one script ----------------------------------------------------------------------------------------

export function ScriptScene() {
  const { t } = useTranslation();
  const s = useContent((x) => x.script);
  const setScene = useStage((x) => x.setScene);
  const [edit, setEdit] = useState("");
  if (!s) return <section className="px-5 pt-4"><p className="t-body text-s-ink-2">{t("scene.script.empty")}</p></section>;

  async function revise(e: FormEvent) {
    e.preventDefault();
    if ([...edit.trim()].length < 3) return;
    try {
      await reviseScript(s!.id, edit.trim());
      setEdit("");
      useStage.getState().showToast(t("content.revising"));
      setScene("scripts");
    } catch {
      useStage.getState().showToast(t("content.revise_failed"));
    }
  }

  return (
    <section className="px-5 pt-2 pb-6 flex flex-col gap-1 scene-in" aria-label={s.title} data-testid="scene-script">
      <button type="button" onClick={() => setScene("scripts")} className="self-start inline-flex items-center gap-1.5 h-11 -ml-1.5 px-1.5 t-small font-medium text-s-ink-2">
        <ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true" />{t("content.all_scripts")}
      </button>
      <h1 className="t-title">{s.title}</h1>
      <p className="t-small text-s-ink-3">{t("content.script_meta", { sec: s.duration_sec, n: s.beats.length, status: t(statusKey(s.status)) })}</p>
      <ol className="mt-4 border-t border-stage-line">
        {stepsOf(s).map((b, i) => (
          <li key={i} className="py-[14px] border-b border-stage-line">
            <span className="block t-small text-s-ink-3">{b.label}</span>
            {b.show && <span className="block t-small text-s-ink-3" data-testid="beat-show">{t("content.in_frame", { show: b.show })}</span>}
            {b.text && <span className="t-body">{b.text}</span>}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-2 mt-4">
        <Button onClick={() => void openShoot(s.id)}>{t("content.shoot_this")}</Button>
        <Button variant="secondary" onClick={() => void toTelegram([s.id], t)}>{t("content.to_telegram_short")}</Button>
      </div>
      <form onSubmit={revise} className="flex gap-2 mt-4">
        <input
          value={edit}
          onChange={(e) => setEdit(e.target.value)}
          maxLength={300}
          placeholder={t("content.revise_placeholder")}
          aria-label={t("content.revise_placeholder")}
          className="flex-1 min-w-0 min-h-[44px] rounded-[12px] bg-stage-2 px-3 text-s-ink placeholder:text-s-ink-3"
        />
        <Button type="submit" variant="secondary" disabled={[...edit.trim()].length < 3}>{t("content.revise")}</Button>
      </form>
    </section>
  );
}

// --- teleprompter --------------------------------------------------------------------------------------

const mmss = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

export function ShootScene() {
  const { t } = useTranslation();
  const s = useContent((x) => x.script);
  const step = useContent((x) => x.step);
  const stepAt = useContent((x) => x.stepAt);
  const goStep = useContent((x) => x.goStep);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!s) return <section className="px-5 pt-4"><p className="t-body text-s-ink-2">{t("scene.shoot.empty")}</p></section>;
  const steps = stepsOf(s);
  const cur = steps[step]!;

  async function shot() {
    try {
      await markShot(s!.id);
      useStage.getState().showToast(t("content.shot_done"));
      useStage.getState().setScene("today");
    } catch {
      useStage.getState().showToast(t("chat.error.unknown"));
    }
  }

  return (
    <section className="px-5 pt-4 pb-6 flex flex-col scene-in" aria-label={t("scene.shoot.title")} data-testid="scene-shoot">
      <div className="flex justify-between items-baseline gap-4">
        <span className="t-small text-s-ink-2" data-testid="shoot-step">{t("content.step", { n: step + 1, total: steps.length, label: cur.label })}</span>
        <span className="tnum text-[17px] leading-6 font-medium text-s-ink-2" aria-label={t("content.timer")}>{mmss(Math.max(0, Math.floor((now - stepAt) / 1000)))}</span>
      </div>
      {cur.show && cur.text && <p className="t-small text-s-ink-3 mt-5" data-testid="beat-show">{t("content.in_frame", { show: cur.show })}</p>}
      <p className={`prompter ${cur.show && cur.text ? "mt-2" : "mt-5"} mb-2 min-h-[210px]`} aria-live="polite" data-testid="prompter">{cur.text || cur.show}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => goStep(-1)} disabled={step === 0}>{t("content.back")}</Button>
        <Button onClick={() => goStep(1)} disabled={step === steps.length - 1}>{t("content.next")}</Button>
        <Button variant="secondary" onClick={() => void shot()}>{s.status === "shot" ? t("content.status.shot") : t("content.shot")}</Button>
      </div>
      <p className="t-small text-s-ink-3 mt-4">{t("content.shoot_note")}</p>
    </section>
  );
}

// --- places ------------------------------------------------------------------------------------------

export function LocationsScene() {
  const { t } = useTranslation();
  const locations = useContent((s) => s.locations);
  const cameraOn = useCamera((s) => s.on);
  const setScene = useStage((s) => s.setScene);
  const [picked, setPicked] = useState<number | null>(null);
  const [name, setName] = useState("");
  // On a phone a new place is found with the back camera (pocket Efi §7); the laptop keeps the front-camera form.
  const desktop = useMediaQuery(DESKTOP_QUERY) && !inTelegram();
  const [finding, setFinding] = useState(false);

  async function remember(e: FormEvent) {
    e.preventDefault();
    const frame = await captureFrame();
    if (!frame || !name.trim()) return;
    try {
      await saveLocation(name.trim(), frame);
      setName("");
      useStage.getState().showToast(t("toast.location_saved", { name: name.trim() }));
    } catch {
      useStage.getState().showToast(t("content.location_failed"));
    }
  }

  const list = locations ?? [];
  const withReason = list.some((l) => l.reason);
  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-3 scene-in" aria-label={t("scene.locations.title")} data-testid="scene-locations">
      <h1 className="t-title">{withReason ? t("content.pick_place") : t("scene.locations.title")}</h1>
      {list.length === 0 ? <p className="t-body text-s-ink-2">{t("scene.locations.empty")}</p> : (
        <div className="flex flex-col gap-1.5">
          {list.slice(0, withReason ? 3 : 10).map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={picked === l.id}
              onClick={() => setPicked(l.id)}
              className={`grid grid-cols-[76px_minmax(0,1fr)] gap-x-[14px] items-center w-full p-1.5 rounded-[16px] text-left ${picked === l.id ? "bg-stage-2" : ""}`}
            >
              <span className="row-span-2 aspect-square rounded-[14px] bg-stage-2 overflow-hidden grid place-items-center text-s-ink-3">
                {l.photo_url ? <img src={l.photo_url} alt="" className="w-full h-full object-cover" /> : <MapPin size={22} strokeWidth={1.75} aria-hidden="true" />}
              </span>
              <span className="font-semibold text-[17px] leading-[22px] self-end">{l.name}</span>
              <span className="text-[14px] leading-5 text-s-ink-2 self-start">{l.reason ?? l.note ?? ""}</span>
            </button>
          ))}
        </div>
      )}
      {withReason && (
        <div className="flex gap-2 mt-2">
          <Button onClick={() => {
            const l = list.find((x) => x.id === (picked ?? list[0]?.id));
            if (l) useStage.getState().showToast(t("content.place_chosen", { name: l.name }));
            setScene("today");
          }}>{t("content.yes")}</Button>
          <Button variant="secondary" onClick={() => setScene("today")}>{t("content.no")}</Button>
        </div>
      )}
      {!desktop && list.length < 10 && (
        <Button variant="secondary" className="self-start mt-3" onClick={() => setFinding(true)}>
          <MapPin size={18} strokeWidth={1.75} aria-hidden="true" />{t("place_screen.find")}
        </Button>
      )}
      {finding && (
        <PlaceView
          onSaved={(saved) => {
            setFinding(false);
            useStage.getState().showToast(t("toast.location_saved", { name: saved }));
          }}
          onClose={() => setFinding(false)}
        />
      )}
      {desktop && cameraOn && list.length < 10 && (
        <form onSubmit={remember} className="flex gap-2 mt-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            placeholder={t("content.place_name")}
            aria-label={t("content.place_name")}
            className="flex-1 min-w-0 min-h-[44px] rounded-[12px] bg-stage-2 px-3 text-s-ink placeholder:text-s-ink-3"
          />
          <Button type="submit" variant="secondary" disabled={!name.trim()}>{t("content.remember_place")}</Button>
        </form>
      )}
      {desktop && !cameraOn && <p className="t-small text-s-ink-3">{t("content.place_hint")}</p>}
    </section>
  );
}
