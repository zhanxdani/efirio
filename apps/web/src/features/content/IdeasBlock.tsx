// The idea bank in «Сценарии» (pocket Efi §6): every idea, newest first, «стала темой» for one a night topic took, and a
// delete button on each (a plain RLS delete). The idea screen shows its last three with the same rows.
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import type { IdeaCard } from "../../types/db";
import { localDay } from "../ration/store";
import { useStage } from "../stage/store";
import { deleteIdea, useContent } from "./store";

const DAY_MS = 86_400_000;
/** Until the profile is read (the content store learns the timezone with the owner). */
export const DEFAULT_TZ = "Asia/Bishkek";

/** «только что», «сегодня», «вчера», «N дня назад» — by the blogger's local days. */
export function ideaAge(createdAt: string, now: Date, timezone: string, t: (k: string, o?: Record<string, unknown>) => string): string {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return "";
  if (now.getTime() - at.getTime() < 2 * 60_000) return t("ideas.just_now");
  const days = Math.round((Date.parse(localDay(now, timezone)) - Date.parse(localDay(at, timezone))) / DAY_MS);
  if (days <= 0) return t("ideas.today");
  if (days === 1) return t("ideas.yesterday");
  return t("ideas.days_ago", { count: days });
}

/** One idea: its words, then its age and «стала темой». */
export function IdeaRow({ idea, isNew, now, timezone, onDelete }: {
  idea: IdeaCard;
  isNew?: boolean;
  now: Date;
  timezone: string;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();
  const meta = [ideaAge(idea.created_at, now, timezone, t), idea.used_topic_id !== null ? t("ideas.used") : ""].filter(Boolean).join(" · ");
  return (
    <li className="idea-row" data-testid="idea-row" data-new={isNew ? "true" : "false"}>
      <span className="idea-dot" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block" data-idea-text>{idea.text}</span>
        {meta && <small className="block mt-[3px] text-[12px] text-s-ink-3">{meta}</small>}
      </span>
      {onDelete && (
        <button
          type="button"
          onClick={onDelete}
          aria-label={t("ideas.delete", { text: idea.text })}
          className="shrink-0 -my-2 -mr-2 grid place-items-center w-11 h-11 rounded-full text-s-ink-3 hover:text-s-ink"
        >
          <Trash2 size={18} strokeWidth={1.75} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

export function IdeasBlock() {
  const { t } = useTranslation();
  const ideas = useContent((s) => s.ideas);
  const timezone = useContent((s) => s.owner?.timezone) ?? DEFAULT_TZ;
  const [busy, setBusy] = useState<number | null>(null);
  if (ideas === null) return null;
  const now = new Date();

  const remove = async (id: number) => {
    if (busy !== null) return;
    setBusy(id);
    try {
      await deleteIdea(id);
    } catch {
      useStage.getState().showToast(t("ideas.delete_failed"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="mt-6 flex flex-col gap-2" aria-label={t("ideas.bank", { count: ideas.length })} data-testid="ideas-block">
      <h2 className="text-[19px] leading-6 font-bold">{t("ideas.bank", { count: ideas.length })}</h2>
      {ideas.length === 0 ? (
        <p className="t-body text-s-ink-2">{t("ideas.empty")}</p>
      ) : (
        <ul className="idea-list">
          {ideas.map((i) => <IdeaRow key={i.id} idea={i} now={now} timezone={timezone} onDelete={() => void remove(i.id)} />)}
        </ul>
      )}
    </section>
  );
}
