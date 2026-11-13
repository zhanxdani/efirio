import { useTranslation } from "react-i18next";
import { useStage } from "./store";
import type { Scene } from "../../types/db";

export const NAV_SCENES: Scene[] = ["today", "ration", "scripts", "research", "settings"];

/** Scene shortcuts (F-11). Stage 0 has no data yet, so the value on the right is «пусто». */
export function NavList({ withValues }: { withValues: boolean }) {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const setScene = useStage((s) => s.setScene);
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
                onClick={() => setScene(s)}
                className={`w-full min-h-[44px] px-3 rounded-[12px] flex items-center justify-between text-left ${current ? "bg-surface font-semibold" : "hover:bg-surface"}`}
              >
                <span>{t(`nav.${s}`)}</span>
                {withValues && s !== "settings" && <span className="t-small text-ink-3">{t("nav.empty")}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
