// «Дело сделано» (pocket Efi §9): the minutes on the device, the reels of the day, today's offered tasks with ticks,
// «Ещё дело» and «Хватит на сегодня». Never «не успела»: over 10 minutes it is just «{N} мин».
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import type { TodayView } from "../../types/db";
import { useStage } from "../stage/store";
import { usePocket } from "./store";

export function DoneView({ today, day }: { today: TodayView | null; day: string }) {
  const { t } = useTranslation();
  const minutes = usePocket((s) => s.lastMinutes) ?? 0;
  const offered = usePocket((s) => s.offered);
  const done = usePocket((s) => s.done);
  const total = today?.total ?? 0;

  function enough() {
    usePocket.getState().enough(day);
    useStage.getState().setPocketView("rest");
  }

  return (
    <section className="min-h-full px-[22px] pt-[26px] pb-5 flex flex-col scene-in" aria-label={t("pocket.done.kicker")} data-testid="task-done">
      <p className="text-[12px] tracking-[.14em] uppercase font-bold text-accent">{t("pocket.done.kicker")}</p>
      <p className="mt-3.5 font-display font-extrabold text-[44px] leading-[1.05] tracking-[-1px]">{t("pocket.done.title")}</p>
      <div className="my-[18px] flex gap-2.5">
        <div className="flex-1 rounded-[18px] bg-stage-2 p-3.5">
          <b className="block text-[22px] tabular-nums">{t("pocket.done.minutes", { n: minutes })}</b>
          {minutes <= 10 && <small className="text-[13px] text-s-ink-3">{t("pocket.done.of10")}</small>}
        </div>
        {total > 0 && (
          <div className="flex-1 rounded-[18px] bg-stage-2 p-3.5">
            <b className="block text-[22px] tabular-nums">{t("pocket.done.reels", { shot: today?.shot ?? 0, count: total })}</b>
            <small className="text-[13px] text-s-ink-3">{t("pocket.done.reels_label", { count: total })}</small>
          </div>
        )}
      </div>
      <ul className="flex flex-col gap-2">
        {offered.map((k) => {
          const ok = done.includes(k);
          return (
            <li key={k} data-testid="done-item" data-done={ok} className={`flex items-center gap-2.5 text-[15px] ${ok ? "text-s-ink" : "text-s-ink-3"}`}>
              <i className={`w-5 h-5 rounded-full inline-flex items-center justify-center shrink-0 ${ok ? "bg-accent text-on-accent" : "ring-2 ring-inset ring-stage-3"}`} aria-hidden="true">
                {ok && <Check size={13} strokeWidth={3} />}
              </i>
              {t(`pocket.done.plan.${k}`)}
            </li>
          );
        })}
      </ul>
      <div className="mt-auto pt-6 flex flex-col gap-3">
        <Button onClick={() => useStage.getState().setPocketView("card")} className="w-full">{t("pocket.done.more")}</Button>
        <Button variant="secondary" onClick={enough} className="w-full">{t("pocket.done.enough")}</Button>
      </div>
    </section>
  );
}
