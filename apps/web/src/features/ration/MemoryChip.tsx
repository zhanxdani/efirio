import { useTranslation } from "react-i18next";
import { useStage } from "../stage/store";
import { usePriv } from "./parts";
import { useRation } from "./store";

/** Плашка-память (F-32, F-55): «рацион · осталось 640 ккал». Only with coaching on and a norm; tap opens the ration. */
export function MemoryChip() {
  const { t } = useTranslation();
  const view = useRation((s) => s.view);
  const setScene = useStage((s) => s.setScene);
  const p = usePriv();
  if (!view || !view.coaching || view.remaining === null) return null;
  return (
    <button
      type="button"
      data-testid="memory-chip"
      onClick={() => {
        useRation.getState().clearAllowance();
        setScene("ration");
      }}
      // a 32 px pill inside a 44 px tap area (N-7)
      className="inline-flex items-center min-h-[44px] -my-1.5"
    >
      <span className="sky-chip inline-flex items-center gap-1.5 h-8 px-3 rounded-full t-small font-semibold tnum">
        <i className="w-2 h-2 rounded-full bg-accent" aria-hidden="true" />
        {t("ration.chip", { left: p(view.remaining) })}
      </span>
    </button>
  );
}
