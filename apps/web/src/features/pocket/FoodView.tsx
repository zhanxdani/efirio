// «Еда» (pocket Efi §8, prototype screens 12–13): the rear viewfinder with «тарелку целиком, сверху» and a white shutter.
// One frame (not mirrored) goes to food_photo; the server logs the dishes it sees by the same path as voice and hand
// entries (§10.3 checks) and sends the new ration. The sheet «Записала в рацион»: the dishes and their calories, and
// «осталось N ккал» only while the server gives advice (coaching on, not soft) — never a norm here.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError } from "../../shared/lib/api";
import { Button } from "../../shared/ui/Button";
import type { FoodEntry, FoodPhotoResult } from "../../types/db";
import { captureFrame, useCamera } from "../camera/camera";
import { foodPhoto } from "../ration/store";
import { useStage } from "../stage/store";
import { RearViewfinder } from "./RearViewfinder";
import { usePocket } from "./store";

type Note = "not_food" | "limited" | "failed" | null;
const NOTE_KEY: Record<Exclude<Note, null>, string> = {
  not_food: "food_screen.not_food",
  limited: "food_screen.limited",
  failed: "food_screen.failed",
};

function DishLine({ item }: { item: FoodEntry }) {
  const { t } = useTranslation();
  return (
    <p className="text-[17px] font-semibold">
      {item.qty !== null && item.unit
        ? t("food_screen.kcal_portion", { kcal: item.kcal, qty: item.qty, unit: item.unit })
        : t("food_screen.kcal", { kcal: item.kcal })}
    </p>
  );
}

export function FoodView() {
  const { t } = useTranslation();
  const cameraOn = useCamera((s) => s.on && s.facing === "environment");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [result, setResult] = useState<FoodPhotoResult | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const shoot = async () => {
    if (busy || !cameraOn) return;
    setBusy(true);
    setNote(null);
    try {
      const frame = await captureFrame();
      if (!frame) throw new Error("no frame");
      const r = await foodPhoto(frame);
      if (alive.current) setResult(r);
    } catch (e) {
      if (!alive.current) return;
      const code = e instanceof ApiError ? e.code : "";
      setNote(code === "not_food" ? "not_food" : code === "rate_limited" ? "limited" : "failed");
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const finish = () => {
    usePocket.getState().finish("food", Date.now());
    useStage.getState().setPocketView("done");
  };
  const fix = () => {
    usePocket.getState().finish("food", Date.now());
    useStage.getState().setScene("ration");
  };
  // Once the dishes are logged the task is done: ✕ is «Готово».
  const close = () => (result ? finish() : useStage.getState().setPocketView("card"));

  if (result) {
    const left = result.ration.coaching && !result.soft ? result.ration.remaining : null;
    const single = result.items.length === 1 ? result.items[0]! : null;
    return (
      <RearViewfinder onClose={close}>
        <div className="rear-sheet" data-testid="food-sheet">
          <div className="rear-grab" aria-hidden="true" />
          <p className="text-[12px] tracking-[.14em] uppercase font-bold text-accent-edge">{t("food_screen.saved")}</p>
          {single ? (
            <div data-testid="food-item">
              <h1 className="mt-2 mb-1 text-[26px] leading-[1.15] font-bold">{single.name}</h1>
              <DishLine item={single} />
            </div>
          ) : (
            <ul className="mt-2 flex flex-col gap-2">
              {result.items.map((i) => (
                <li key={i.id} data-testid="food-item">
                  <p className="text-[19px] leading-6 font-bold">{i.name}</p>
                  <DishLine item={i} />
                </li>
              ))}
            </ul>
          )}
          {left !== null && (
            <div className="mt-3.5 flex flex-wrap gap-2">
              <span className="inline-flex items-center h-[30px] px-3 rounded-full bg-surface text-[13px] font-semibold text-ink-2">
                {t("food_screen.left", { n: left })}
              </span>
            </div>
          )}
          <div className="mt-[18px] flex gap-2.5">
            <Button variant="light" className="flex-1" onClick={fix}>{t("food_screen.fix")}</Button>
            <Button className="flex-1" onClick={finish}>{t("food_screen.done")}</Button>
          </div>
        </div>
      </RearViewfinder>
    );
  }

  return (
    <RearViewfinder onClose={close}>
      <div className="rec-bot">
        <p className="rec-hint"><span role="status">{busy ? t("food_screen.looking") : note ? t(NOTE_KEY[note]) : t("food_screen.hint")}</span></p>
        <span className="rec-round-gap" />
        <button
          type="button"
          className="rec-shutter rec-photo"
          aria-label={t("food_screen.shoot")}
          disabled={busy || !cameraOn}
          onClick={() => void shoot()}
        >
          <i aria-hidden="true" />
        </button>
        <span className="rec-round-gap" />
      </div>
    </RearViewfinder>
  );
}
