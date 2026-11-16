// Manual ration input (SPEC F-27, F-28, F-30): everything the voice does is also possible by hand. Values go to
// app-actions; the server validates them and computes the norm.
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { formatDayMonth } from "../../shared/lib/dates";
import { ACTIVITIES, type Activity, type NutritionProfile, type Sex } from "../../types/db";
import { deleteFood, EMPTY_PROFILE, saveFood, saveNutrition, saveWeight } from "./store";
import type { SavedNorm } from "./store";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="t-small text-s-ink-2">{label}</span>
      {children}
    </label>
  );
}

const toNum = (s: string): number | null => {
  const n = Number(s.replace(",", ".").trim());
  return s.trim() === "" || !Number.isFinite(n) ? null : n;
};

/** The ration profile: sex, birth year, height, weight, activity, goal (F-27). */
export function NutritionForm({ initial, onDone }: { initial: NutritionProfile | null; onDone?: () => void }) {
  const { t } = useTranslation();
  const p = initial ?? EMPTY_PROFILE;
  const [sex, setSex] = useState<Sex | null>(p.sex);
  const [birth, setBirth] = useState(p.birth_year?.toString() ?? "");
  const [height, setHeight] = useState(p.height_cm?.toString() ?? "");
  const [weight, setWeight] = useState(p.weight_kg?.toString() ?? "");
  const [activity, setActivity] = useState<Activity | "">(p.activity ?? "");
  const [goal, setGoal] = useState(p.goal_weight_kg?.toString() ?? "");
  const [goalDate, setGoalDate] = useState(p.goal_date ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState(false);

  function message(norm: SavedNorm | null, minor: boolean): string | null {
    if (minor) return t("ration.minor");
    if (!norm) return null;
    let m = t("ration.saved_norm", { kcal: norm.daily_kcal });
    if (norm.unrealistic) m += " " + (norm.realistic_date ? t("ration.unrealistic", { date: formatDayMonth(norm.realistic_date) }) : t("ration.unreachable"));
    else if (norm.needs_date) m += " " + t("ration.needs_date");
    return m;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const payload: Record<string, unknown> = {};
    if (sex) payload.sex = sex;
    const fields: [string, string][] = [["birth_year", birth], ["height_cm", height], ["weight_kg", weight], ["goal_weight_kg", goal]];
    for (const [k, v] of fields) {
      const n = toNum(v);
      if (n !== null) payload[k] = n;
    }
    if (activity) payload.activity = activity;
    if (goalDate) payload.goal_date = goalDate;
    if (Object.keys(payload).length === 0) return;
    setBusy(true);
    setError(false);
    try {
      const r = await saveNutrition(payload);
      setNote(message(r.norm, r.minor));
      onDone?.();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label={t("ration.form.title")} data-testid="nutrition-form">
      <fieldset className="flex flex-col gap-1.5">
        <legend className="t-small text-s-ink-2 mb-1.5">{t("ration.form.sex")}</legend>
        <div className="flex gap-2" role="radiogroup">
          {(["female", "male"] as const).map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={sex === s}
              onClick={() => setSex(s)}
              className={`flex-1 min-h-[44px] rounded-full ${sex === s ? "bg-s-ink text-stage" : "bg-stage-2 hover:bg-stage-3"}`}
            >
              {t(`ration.form.${s}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="grid grid-cols-3 gap-2">
        <Field label={t("ration.form.birth_year")}>
          <input className="stage-field tnum" inputMode="numeric" value={birth} onChange={(e) => setBirth(e.target.value)} maxLength={4} />
        </Field>
        <Field label={t("ration.form.height")}>
          <input className="stage-field tnum" inputMode="numeric" value={height} onChange={(e) => setHeight(e.target.value)} maxLength={3} />
        </Field>
        <Field label={t("ration.form.weight")}>
          <input className="stage-field tnum" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} maxLength={5} />
        </Field>
      </div>
      <Field label={t("ration.form.activity")}>
        <select className="stage-field" value={activity} onChange={(e) => setActivity(e.target.value as Activity | "")}>
          <option value="" disabled>—</option>
          {ACTIVITIES.map((a) => <option key={a} value={a}>{t(`ration.form.activity_${a}`)}</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t("ration.form.goal_weight")}>
          <input className="stage-field tnum" inputMode="decimal" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={5} />
        </Field>
        <Field label={t("ration.form.goal_date")}>
          <input className="stage-field" type="date" value={goalDate} onChange={(e) => setGoalDate(e.target.value)} />
        </Field>
      </div>
      {note && <p role="status" className="t-body">{note}</p>}
      {error && <p role="alert" className="t-small text-s-danger">{t("ration.save_failed")}</p>}
      <Button type="submit" variant="secondary" disabled={busy} className="self-start">{t("ration.save")}</Button>
    </form>
  );
}

/** Add a food entry by hand, or correct one (F-28). */
export function FoodForm({ entry, onClose }: { entry?: { id: number; name: string; kcal: number }; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(entry?.name ?? "");
  const [kcal, setKcal] = useState(entry ? String(entry.kcal) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(false);
    try {
      await fn();
      onClose();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const n = toNum(kcal);
    if (!name.trim() || n === null) return;
    void run(() => saveFood({ name: name.trim(), kcal: Math.round(n), ...(entry ? { replace_id: entry.id } : {}) }));
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 py-2" data-testid="food-form">
      <div className="grid grid-cols-[1fr_88px] gap-2">
        <Field label={t("ration.food_name")}>
          <input className="stage-field" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
        </Field>
        <Field label={t("ration.food_kcal")}>
          <input className="stage-field tnum" inputMode="numeric" value={kcal} onChange={(e) => setKcal(e.target.value)} maxLength={4} />
        </Field>
      </div>
      {error && <p role="alert" className="t-small text-s-danger">{t("ration.save_failed")}</p>}
      <div className="flex gap-2 flex-wrap">
        <Button type="submit" variant="secondary" disabled={busy}>{t("ration.save")}</Button>
        {entry && (
          <Button variant="secondary" disabled={busy} onClick={() => void run(() => deleteFood(entry.id))} className="text-s-danger">
            {t("ration.delete")}
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={onClose}>{t("ration.cancel")}</Button>
      </div>
    </form>
  );
}

/** Today's weight by hand (F-30). */
export function WeightForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [kg, setKg] = useState("");
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = toNum(kg);
    if (n === null) return;
    setBusy(true);
    setError(false);
    try {
      await saveWeight(n);
      onClose();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="flex items-end gap-2 py-2" data-testid="weight-form">
      <Field label={t("ration.weight_kg")}>
        <input className="stage-field tnum w-28" inputMode="decimal" value={kg} onChange={(e) => setKg(e.target.value)} maxLength={5} autoFocus />
      </Field>
      <Button type="submit" variant="secondary" disabled={busy}>{t("ration.save")}</Button>
      <Button variant="secondary" disabled={busy} onClick={onClose}>{t("ration.cancel")}</Button>
      {error && <p role="alert" className="t-small text-s-danger">{t("ration.save_failed")}</p>}
    </form>
  );
}
