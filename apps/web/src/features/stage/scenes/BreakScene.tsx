import { useTranslation } from "react-i18next";
import { formatDayMonth } from "../../../shared/lib/dates";
import type { BreakKind } from "../store";

/** «Перерыв до <дата>»: the monthly cap is reached or the owner paused the paid features (SPEC §4.12). */
export function BreakScene({ pause }: { pause: BreakKind }) {
  const { t } = useTranslation();
  const cap = pause.kind === "cap";
  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-3 scene-in" aria-label={t("break.paused_title")} role="status">
      <h1 className="t-display" style={{ fontSize: 34, lineHeight: "38px" }}>
        {cap ? t("break.title", { date: pause.until ? formatDayMonth(pause.until).replace(" ", "\u00a0") : "…" /* «1 января» stays on one line */ }) : t("break.paused_title")}
      </h1>
      <p className="t-body text-s-ink-2">{cap ? t("break.cap") : t("break.paused")}</p>
      <p className="t-small text-s-ink-3">{t("break.today_note")}</p>
    </section>
  );
}
