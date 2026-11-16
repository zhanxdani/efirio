import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { useStage } from "../stage/store";
import type { Allowance, WeightPoint } from "../../types/db";

/** F-14 «В кадре»: exact weights and calories become «•••». */
export function usePriv(): (v: number | string) => string {
  const { t } = useTranslation();
  const inFrame = useStage((s) => s.inFrame);
  return (v) => (inFrame ? t("ration.hidden") : typeof v === "number" ? formatNum(v) : v);
}

export function formatNum(n: number): string {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(n);
}

export const UNIT_ICONS = 12;

/** «Пересчёт иконками» (§11.4, §11.6): icons are outlined one by one, then the allowed ones fill with the accent. */
export function UnitGrid({ yes, seq }: { yes: number; seq: number }) {
  const { t } = useTranslation();
  const total = UNIT_ICONS;
  const filled = Math.min(yes, total);
  return (
    <div
      key={seq}
      role="img"
      aria-label={t("ration.units_label", { yes: filled, total })}
      data-testid="unit-grid"
      className="grid grid-cols-6 gap-2.5 my-5"
    >
      {Array.from({ length: total }, (_, i) => (
        <i
          key={i}
          data-yes={i < filled ? "true" : "false"}
          className={`unit unit-play ${i < filled ? "yes" : ""}`}
          style={{ "--i": i, "--n": total, "--y": i } as CSSProperties}
        />
      ))}
    </div>
  );
}

/** «можно» + «N штуки» in the display face, or «нельзя» with a gentle swap (§10.2). */
export function AllowanceHead({ a }: { a: Allowance }) {
  const { t } = useTranslation();
  const amount = t(`ration.units.${a.unit}`, { count: a.units });
  return (
    <div data-testid="allowance">
      <p className="t-small text-s-ink-2">
        {t("ration.food_line", { food: a.food, kcal: formatNum(a.kcal_per_unit), each: t(`ration.each.${a.unit}`) })}
      </p>
      {a.verdict === "yes" ? (
        <p className="allow-result flex items-baseline gap-3 flex-wrap mt-1.5" aria-label={t("ration.result_label", { amount })}>
          <span className="t-small text-s-ink-2">{t("ration.can")}</span>
          <span className="t-display">{amount}</span>
        </p>
      ) : (
        <div className="allow-result mt-1.5">
          <p className="t-display">{t("ration.cannot")}</p>
          <p className="t-body text-s-ink-2 mt-1">{t("ration.cannot_hint")}</p>
        </div>
      )}
    </div>
  );
}

/** The fact line on the accent plate: «осталось X ккал из Y». */
export function FactLine({ remaining, norm }: { remaining: number; norm: number }) {
  const { t } = useTranslation();
  const p = usePriv();
  const text = remaining >= 0
    ? t("ration.left", { left: p(remaining), norm: p(norm) })
    : t("ration.over", { over: p(-remaining), norm: p(norm) });
  return <p className="fact-line" data-testid="fact-line"><span>{text}</span></p>;
}

/** The norm bar: how much of today's norm is eaten. */
export function RationBar({ eaten, norm }: { eaten: number; norm: number }) {
  const pct = Math.max(0, Math.min(100, (eaten / norm) * 100));
  return (
    <div className="h-1.5 rounded-full bg-stage-3 mt-4 overflow-hidden" aria-hidden="true">
      <i className="block h-full rounded-full bg-s-ink" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** The weight of the last 30 days as a line, 80×24 (§11.4). */
export function WeightSpark({ series }: { series: WeightPoint[] }) {
  if (series.length < 2) return null;
  const kgs = series.map((w) => w.kg);
  const min = Math.min(...kgs), max = Math.max(...kgs);
  const span = max - min || 1;
  const points = series.map((w, i) => {
    const x = 2 + (i / (series.length - 1)) * 76;
    const y = 2 + (1 - (w.kg - min) / span) * 20;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return (
    <svg className="w-20 h-6 shrink-0 text-s-ink-2" viewBox="0 0 80 24" fill="none" stroke="currentColor" strokeWidth={1.75}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-testid="weight-spark">
      <polyline points={points} />
    </svg>
  );
}
