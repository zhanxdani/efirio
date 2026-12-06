// «Дубль снят» (pocket Efi §4, prototype screen 3): the take from memory, the system «Поделиться», another take. Once
// the take is given away, «Готово» comes first.
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "../../shared/ui/Button";
import { mmss } from "../studio/PrompterView";
import type { Take } from "./recorder";

interface Props {
  take: Take;
  n: number;
  steps: number;
  savedOnce: boolean;
  /** i18n keys of the lines under the buttons after a save. */
  notes: string[];
  onSave: () => void;
  onDone: () => void;
  onAgain: () => void;
  /** ✕: after a save the same as «Готово», before it asks about the take. */
  onExit: () => void;
}

/** The take as an address for <video>, given back when the take goes (jsdom has no object URLs: null). */
export function useTakeUrl(take: Take): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (typeof URL.createObjectURL !== "function") return;
    const u = URL.createObjectURL(take.blob);
    setUrl(u);
    return () => URL.revokeObjectURL?.(u);
  }, [take]);
  return url;
}

export function TakeSavedView({ take, n, steps, savedOnce, notes, onSave, onDone, onAgain, onExit }: Props) {
  const { t } = useTranslation();
  const url = useTakeUrl(take); // the preview plays the take from memory

  return (
    <div className="rec-saved" data-testid="take-saved">
      <div className="rec-segs" aria-hidden="true">
        {Array.from({ length: steps }, (_, k) => <i key={k} data-state="done" />)}
      </div>
      <div className="rec-row justify-end">
        <button type="button" className="rec-x" aria-label={t("recorder.exit")} onClick={onExit}><X size={20} aria-hidden="true" /></button>
      </div>
      <p className="mt-2 text-[12px] tracking-[.14em] uppercase font-bold text-accent">{t("recorder.saved_title", { n, time: mmss(take.ms) })}</p>
      <div className="rec-thumb">
        {url && <video data-testid="take-preview" src={url} controls playsInline preload="metadata" />}
      </div>
      <div className="flex flex-col gap-2 mt-4">
        {savedOnce && <Button onClick={onDone}>{t("recorder.done")}</Button>}
        <Button variant={savedOnce ? "secondary" : "primary"} onClick={onSave}>{t("recorder.save")}</Button>
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onSave}>{t("recorder.instagram")}</Button>
          <Button variant="secondary" className="flex-1" onClick={onAgain}>{t("recorder.again")}</Button>
        </div>
        {notes.map((k) => <p key={k} className="t-small text-s-ink-2 text-center" role="status">{t(k)}</p>)}
        <p className="t-small text-s-ink-3 text-center">{t("recorder.note")}</p>
      </div>
    </div>
  );
}
