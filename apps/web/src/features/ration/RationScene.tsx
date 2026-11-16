import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { formatDayMonth } from "../../shared/lib/dates";
import { SceneEmpty } from "../stage/scenes/SceneEmpty";
import { FoodForm, NutritionForm, WeightForm } from "./forms";
import { AllowanceHead, FactLine, RationBar, UnitGrid, usePriv, WeightSpark } from "./parts";
import { refreshRation, useRation } from "./store";

/** Units counted by icons; weight and volume are not (TODO(spec): §11.4 shows icons only for pieces). */
const ICON_UNITS = new Set(["piece", "slice", "spoon", "cup"]);

/** Сцена `ration` (§11.4): «можно» and «N штуки», the recount, the fact line, the norm bar, today's entries, goal, weight. */
export function RationScene() {
  const { t } = useTranslation();
  const view = useRation((s) => s.view);
  const status = useRation((s) => s.status);
  const profile = useRation((s) => s.profile);
  const allowance = useRation((s) => s.allowance);
  const seq = useRation((s) => s.allowanceSeq);
  const owner = useRation((s) => s.owner);
  const p = usePriv();
  const [form, setForm] = useState<null | "profile" | "food" | "weight" | number>(null);
  const disclaimer = <p className="t-small text-s-ink-3 mt-4">{t("scene.ration.disclaimer")}</p>;

  if (!view && status === "loading") {
    return (
      <section className="px-5 pt-4 pb-6 flex flex-col gap-3" aria-busy="true" aria-label={t("scene.ration.title")}>
        <div className="h-7 w-32 rounded-[8px] bg-stage-2" />
        <div className="h-14 w-48 rounded-[8px] bg-stage-2" />
        <div className="h-6 w-full rounded-[8px] bg-stage-2" />
        <p className="sr-only">{t("scene.loading")}</p>
      </section>
    );
  }
  if (!view && status === "error") {
    return (
      <SceneEmpty title={t("scene.ration.title")} text={t("scene.error")}>
        <Button variant="secondary" className="self-start" onClick={() => owner && void refreshRation(owner.userId, owner.timezone)}>
          {t("scene.retry")}
        </Button>
      </SceneEmpty>
    );
  }
  // An empty profile with coaching on: the empty state of §11.4 and the way to fill it in.
  if (!view || (view.coaching && !view.complete && view.entries.length === 0)) {
    return (
      <SceneEmpty key="ration" title={t("scene.ration.title")} text={t("scene.ration.empty")}>
        {form === "profile"
          ? <NutritionForm initial={profile} onDone={() => setForm(null)} />
          : <Button className="self-start" onClick={() => setForm("profile")}>{t("ration.fill_profile")}</Button>}
        <p className="t-small text-s-ink-3">{t("scene.ration.disclaimer")}</p>
      </SceneEmpty>
    );
  }

  const norm = view.coaching ? view.daily_kcal : null;
  const showAllowance = allowance && view.coaching && norm !== null;

  return (
    <section className="px-5 pt-4 pb-6 flex flex-col scene-in" aria-label={t("scene.ration.title")} data-testid="ration-scene">
      <h1 className="t-title mb-2">{t("scene.ration.title")}</h1>

      {showAllowance && (
        <>
          <AllowanceHead a={allowance} />
          {ICON_UNITS.has(allowance.unit) && <UnitGrid yes={allowance.units} seq={seq} />}
        </>
      )}

      {norm !== null && view.remaining !== null ? (
        <>
          <div className={showAllowance ? "" : "mt-2"}><FactLine remaining={view.remaining} norm={norm} /></div>
          <RationBar eaten={view.eaten} norm={norm} />
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="t-body text-s-ink-2">{t("ration.eaten", { eaten: p(view.eaten) })}</p>
          {!view.coaching && <p className="t-small text-s-ink-3" data-testid="neutral-note">{t("ration.neutral")}</p>}
          {view.coaching && !view.complete && (
            form === "profile"
              ? <NutritionForm initial={profile} onDone={() => setForm(null)} />
              : <Button className="self-start" onClick={() => setForm("profile")}>{t("ration.fill_profile")}</Button>
          )}
        </div>
      )}

      <h2 className="t-small text-s-ink-3 mt-5 mb-1">{t("ration.entries")}</h2>
      <ul className="flex flex-col">
        {view.entries.length === 0 && <li className="t-small text-s-ink-3 py-2">{t("ration.no_entries")}</li>}
        {view.entries.map((e) =>
          form === e.id ? (
            <li key={e.id}><FoodForm entry={e} onClose={() => setForm(null)} /></li>
          ) : (
            <li key={e.id} className="border-b border-stage-line">
              <button
                type="button"
                onClick={() => setForm(e.id)}
                aria-label={t("ration.edit", { name: e.name })}
                className="w-full min-h-[44px] flex items-center justify-between gap-4 text-left"
              >
                <span className="truncate">{e.name}</span>
                <span className="tnum text-s-ink-2 shrink-0">{t("ration.kcal", { kcal: p(e.kcal) })}</span>
              </button>
            </li>
          )
        )}
      </ul>
      {form === "food"
        ? <FoodForm onClose={() => setForm(null)} />
        : <Button variant="secondary" className="self-start mt-3" onClick={() => setForm("food")}>{t("ration.add_food")}</Button>}

      <div className="mt-4">
        {view.goal && (
          <div className="flex justify-between items-center gap-4 py-3 border-b border-stage-line">
            <span className="text-s-ink-2">{t("ration.goal")}</span>
            <b className="font-medium tnum">{goalText()}</b>
          </div>
        )}
        {form === "weight" ? (
          <WeightForm onClose={() => setForm(null)} />
        ) : (
          <button
            type="button"
            onClick={() => setForm("weight")}
            aria-label={t("ration.add_weight")}
            className="w-full flex justify-between items-center gap-4 py-3 min-h-[44px] border-b border-stage-line text-left"
          >
            <span className="text-s-ink-2">{view.weight.last_day === view.day ? t("ration.weight_today") : t("ration.weight")}</span>
            <span className="inline-flex items-center gap-2.5">
              <WeightSpark series={view.weight.series} />
              <b className="font-medium tnum">{view.weight.last === null ? t("ration.no_weight") : t("ration.kg", { kg: p(view.weight.last) })}</b>
            </span>
          </button>
        )}
        {view.complete && (
          form === "profile"
            ? <div className="pt-3"><NutritionForm initial={profile} onDone={() => setForm(null)} /></div>
            : <Button variant="secondary" className="self-start mt-3" onClick={() => setForm("profile")}>{t("ration.edit_profile")}</Button>
        )}
      </div>
      {disclaimer}
    </section>
  );

  function goalText(): string {
    const g = view!.goal!;
    const delta = g.weight_kg === null ? g.goal_weight_kg : g.goal_weight_kg - g.weight_kg;
    const signed = `${delta > 0 ? "+" : delta < 0 ? "−" : ""}${p(Math.abs(Math.round(delta * 10) / 10))}`;
    return g.goal_date
      ? t("ration.goal_value", { delta: signed, date: formatDayMonth(g.goal_date) })
      : t("ration.goal_value_nodate", { delta: signed });
  }
}

