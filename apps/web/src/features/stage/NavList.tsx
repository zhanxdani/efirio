import { useTranslation } from "react-i18next";
import { useRation } from "../ration/store";
import { usePriv } from "../ration/parts";
import { useStage } from "./store";
import type { Scene } from "../../types/db";

export const NAV_SCENES: Scene[] = ["today", "ration", "scripts", "research", "settings"];

/** Scene shortcuts (F-11). On the laptop the value on the right is the memory chip of §11.2 / F-32 («осталось 25 ккал»). */
export function NavList({ withValues }: { withValues: boolean }) {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const setScene = useStage((s) => s.setScene);
  const ration = useRation((s) => s.view);
  const p = usePriv();
  const value = (s: Scene): string => {
    if (s !== "ration" || !ration) return t("nav.empty");
    if (!ration.coaching) return t("ration.nav_neutral");
    if (ration.remaining === null) return t("ration.nav_fill");
    return t("ration.nav_left", { left: p(ration.remaining) });
  };
  return (
    <nav aria-label={t("nav.scenes")}>
      <ul className="flex flex-col gap-1">
        {NAV_SCENES.map((s) => {
          const current = scene === s;
          return (
            <li key={s}>
              <button
                type="button"
                aria-current={current ? "page" : undefined}
                onClick={() => {
                  // opened by hand: the last «сколько можно» answer is not repeated (§7.2)
                  if (s === "ration") useRation.getState().clearAllowance();
                  setScene(s);
                }}
                className={`w-full min-h-[44px] px-3 rounded-[12px] flex items-center justify-between text-left ${current ? "bg-surface font-semibold" : "hover:bg-surface"}`}
              >
                <span>{t(`nav.${s}`)}</span>
                {withValues && s !== "settings" && <span className="t-small text-ink-3 tnum" data-testid={`nav-value-${s}`}>{value(s)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
