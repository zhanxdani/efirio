// «На сегодня всё» (pocket Efi §10): nothing fits, or «Хватит на сегодня» was pressed. What was done is told by the
// facts of the day; no new tasks are invented, only the quiet hint about the idea box.
import { useTranslation } from "react-i18next";
import type { TodayView } from "../../types/db";

export function RestView({ today, enough }: { today: TodayView | null; enough: boolean }) {
  const { t } = useTranslation();
  const reels = !!today && today.total > 0 && today.shot === today.total;
  const stories = !!today && today.stories.length > 0 && today.stories.every((s) => s.status === "shot");
  const line = [reels && t("pocket.rest.reels"), stories && t("pocket.rest.stories"), t("pocket.rest.tomorrow")].filter(Boolean).join(" ");
  return (
    <section className="min-h-full px-[30px] py-8 flex flex-col items-center justify-center text-center scene-in" data-testid="task-rest">
      <div className="relative w-[120px] h-[120px] mb-7 rounded-full overflow-hidden" aria-hidden="true"
        style={{ background: "radial-gradient(circle at 35% 35%,#fff3c4,#ffd36b 70%)", boxShadow: "0 0 60px 10px rgba(255,211,107,.35)" }}>
        <i className="absolute w-24 h-24 rounded-full bg-stage -right-[18px] -top-2.5" />
      </div>
      <h1 className="font-display font-extrabold text-[30px] leading-[1.15] tracking-[-.5px] mb-3.5">
        {enough ? t("pocket.rest.enough") : t("pocket.rest.title")}
      </h1>
      <p className="text-[16px] leading-[1.5] text-s-ink-2">{line}</p>
      <p className="mt-[26px] text-[14px] text-s-ink-3 bg-stage-2 rounded-[14px] px-3.5 py-2.5">{t("pocket.rest.hint")}</p>
    </section>
  );
}
