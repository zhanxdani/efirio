// «Идея в копилку» (pocket Efi §6, prototype screens 9–10): a view of the task scene. The session listens at once,
// without a word from Efi; the first phrase goes to the idea bank as said (no model, nothing spoken) and the microphone
// closes. «Написать» sends the same turn typed. Then «Записала»: the box, its last three ideas with the new one lit.
// The server does not send back what it heard on this turn, so the words show on «Записала», in the new idea's row.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Keyboard, X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import type { IdeaCard } from "../../types/db";
import { DEFAULT_TZ, IdeaRow } from "../content/IdeasBlock";
import { refreshContent, useContent } from "../content/store";
import { useStage } from "../stage/store";
import { cancelIdea, listenForIdea, sendIdeaText, useVoice } from "../voice/controller";
import type { IdeaResult } from "../voice/controller";
import { usePocket } from "./store";

type Phase = "listen" | "write" | "saved";
type Note = "empty" | "ideas_full" | "failed" | null;
type Saved = { id: number; text: string; duplicate: boolean };

const NOTE_KEY: Record<Exclude<Note, null>, string> = {
  empty: "idea_screen.empty",
  ideas_full: "idea_screen.full",
  failed: "idea_screen.failed",
};

export function IdeaView() {
  const { t } = useTranslation();
  const status = useVoice((s) => s.status);
  const ideas = useContent((s) => s.ideas);
  const timezone = useContent((s) => s.owner?.timezone) ?? DEFAULT_TZ;
  const [phase, setPhase] = useState<Phase>("listen");
  const [note, setNote] = useState<Note>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const alive = useRef(true);
  const lastStatus = useRef(status);

  // A new phrase is on its way: the last note («Не расслышала…») gives way to «Записываю…».
  useEffect(() => {
    if (status === "thinking" && lastStatus.current === "listening") setNote(null);
    lastStatus.current = status;
  }, [status]);

  const onIdea = (r: IdeaResult) => {
    if (!alive.current) return;
    setSending(false);
    if ("error" in r) return setNote(r.error);
    setNote(null);
    setText("");
    setSaved(r);
    setPhase("saved");
    void refreshContent(["ideas"]);
  };

  const listen = () => {
    setPhase("listen");
    setNote(null);
    setSaved(null);
    // No microphone (or no permission): the words can still be typed.
    void listenForIdea(onIdea).then((ok) => {
      if (!ok && alive.current) setPhase((p) => (p === "listen" ? "write" : p));
    });
  };

  useEffect(() => {
    alive.current = true;
    listen();
    return () => {
      alive.current = false;
      void cancelIdea();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once per visit

  const write = () => {
    void cancelIdea();
    setNote(null);
    setPhase("write");
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (!words || sending) return;
    setSending(true);
    setNote(null);
    void sendIdeaText(words, onIdea);
  };
  const finish = () => {
    usePocket.getState().finish("idea", Date.now());
    useStage.getState().setPocketView("done");
  };
  // After «Записала» the task is done: ✕ is «Готово».
  const exit = () => {
    if (phase === "saved") return finish();
    void cancelIdea();
    useStage.getState().setPocketView("card");
  };

  const close = (
    <button type="button" onClick={exit} aria-label={t("recorder.exit")} className="grid place-items-center w-11 h-11 rounded-full bg-stage-2 text-s-ink">
      <X size={20} aria-hidden="true" />
    </button>
  );

  if (phase === "saved" && saved) {
    const list = ideas ?? [];
    const known = list.find((i) => i.id === saved.id);
    const fresh: IdeaCard = known ?? { id: saved.id, text: saved.text, used_topic_id: null, created_at: new Date().toISOString() };
    const rows = [fresh, ...list.filter((i) => i.id !== saved.id)].slice(0, 3);
    const count = known ? list.length : list.length + 1;
    const now = new Date();
    return (
      <section className="min-h-full px-[22px] pt-4 pb-4 flex flex-col scene-in" aria-label={t("idea_screen.title")} data-testid="idea-saved">
        <div className="flex justify-end">{close}</div>
        <p className="mt-2 text-[12px] tracking-[.14em] uppercase font-bold text-accent">{t("idea_screen.kicker", { count })}</p>
        <h1 className="mt-2.5 text-[24px] leading-[1.2] font-bold tracking-[-.3px]">{t("idea_screen.saved")}</h1>
        {saved.duplicate && <p className="mt-2 t-body text-s-ink-2" role="status">{t("idea_screen.duplicate")}</p>}
        <ul className="idea-list mt-3.5">
          {rows.map((i) => <IdeaRow key={i.id} idea={i} isNew={i.id === saved.id} now={now} timezone={timezone} />)}
        </ul>
        <div className="mt-auto pt-6 flex gap-2.5">
          <Button variant="secondary" className="flex-1" onClick={listen}>{t("idea_screen.more")}</Button>
          <Button className="flex-1" onClick={finish}>{t("idea_screen.done")}</Button>
        </div>
      </section>
    );
  }

  const listening = status === "listening";
  const thinking = status === "thinking" || status === "speaking";
  const idle = !listening && !thinking && status !== "starting";
  const line = note ? t(NOTE_KEY[note]) : thinking ? t("idea_screen.saving") : "";

  return (
    <section className="min-h-full px-[22px] pt-4 pb-4 flex flex-col scene-in" aria-label={t("idea_screen.title")} data-testid="idea-view">
      <div className="flex justify-end">{close}</div>
      {phase === "listen" ? (
        <>
          <div className="flex-1 flex flex-col items-center justify-center text-center px-1">
            <div className="idea-orb" data-testid="idea-orb" data-live={listening ? "true" : "false"} aria-hidden="true" />
            <p className="mt-6 text-[12px] tracking-[.14em] uppercase font-bold text-accent">{t("idea_screen.title")}</p>
            <p className="mt-3 min-h-[64px] text-[20px] leading-[1.35] font-semibold" role="status">
              {line}
              {!line && listening && <i className="idea-caret" aria-hidden="true" />}
            </p>
          </div>
          <p className="text-center t-small text-s-ink-3">{t("idea_screen.hint")}</p>
          <div className="mt-4 flex gap-2.5">
            <Button variant="secondary" className="flex-1" onClick={write}>
              <Keyboard size={18} strokeWidth={1.75} aria-hidden="true" />{t("idea_screen.write")}
            </Button>
            {idle && note === "ideas_full" && (
              <Button className="flex-1" onClick={() => useStage.getState().setScene("scripts")}>{t("idea_screen.to_bank")}</Button>
            )}
            {idle && note !== "ideas_full" && <Button className="flex-1" onClick={listen}>{t("idea_screen.listen")}</Button>}
          </div>
        </>
      ) : (
        <form onSubmit={submit} className="flex-1 flex flex-col">
          <p className="mt-2 text-[12px] tracking-[.14em] uppercase font-bold text-accent">{t("idea_screen.title")}</p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            aria-label={t("idea_screen.field")}
            placeholder={t("idea_screen.placeholder")}
            maxLength={300}
            rows={4}
            autoFocus
            className="mt-3 w-full rounded-2xl bg-stage-2 px-4 py-3 text-[17px] leading-[1.4] text-s-ink placeholder:text-s-ink-3 resize-none outline-none focus:ring-2 focus:ring-accent"
          />
          {note && <p className="mt-2 t-small text-s-ink-2" role="status">{t(NOTE_KEY[note])}</p>}
          <div className="mt-auto pt-6 flex flex-col gap-1">
            <Button type="submit" disabled={sending || text.trim().length === 0}>{t("idea_screen.send")}</Button>
            <button type="button" className="rec-link" onClick={listen}>{t("idea_screen.voice")}</button>
          </div>
        </form>
      )}
    </section>
  );
}
