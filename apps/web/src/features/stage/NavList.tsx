import { useTranslation } from "react-i18next";
import { useRation } from "../ration/store";
import { refreshContent, useContent } from "../content/store";
import { usePriv } from "../ration/parts";
import { useResearch } from "../research/store";
import { useStage } from "./store";
import type { Scene } from "../../types/db";

export const NAV_SCENES: Scene[] = ["today", "ration", "scripts", "research", "settings"];

/** The live value of a scene's row (F-32): «3 темы», «2 готовы», «осталось 640 ккал», «58 роликов»; «пусто» without one. */
export function useSceneValue(): (s: Scene) => string {
  const { t } = useTranslation();
  const ration = useRation((s) => s.view);
  const today = useContent((s) => s.today);
  const scripts = useContent((s) => s.scripts);
  const research = useResearch((s) => s.view);
  const p = usePriv();
  return (s: Scene): string => {
    if (s === "today") return today && today.topics.length ? t("content.nav_topics", { count: today.topics.length }) : t("nav.empty");
    if (s === "scripts") {
      const ready = scripts?.ready ?? (today ? today.total - today.shot : 0);
      return ready ? t("content.nav_ready", { count: ready }) : t("nav.empty");
    }
    if (s === "research") return research && research.count ? t("research.nav", { count: research.count }) : t("nav.empty");
    if (s !== "ration" || !ration) return t("nav.empty");
    if (!ration.coaching) return t("ration.nav_neutral");
    if (ration.remaining === null) return t("ration.nav_fill");
    return t("ration.nav_left", { left: p(ration.remaining) });
  };
}

/** Pressing a scene's row: the ration opened by hand forgets the last «сколько можно» answer (§7.2); the scene that is
 *  already open is read again (a press means «покажи свежее»). */
export function goToScene(s: Scene): void {
  const stage = useStage.getState();
  if (s === "ration") useRation.getState().clearAllowance();
  if (s === stage.scene && (s === "today" || s === "scripts")) void refreshContent([s]);
  stage.setScene(s);
}

/** Scene shortcuts (F-11). On the laptop the value on the right is the memory chip of §11.2 / F-32 («осталось 25 ккал»). */
export function NavList({ withValues }: { withValues: boolean }) {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const value = useSceneValue();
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
                onClick={() => goToScene(s)}
                className={`w-full min-h-[46px] px-3 rounded-[14px] flex items-center justify-between gap-2 text-left ${current ? "bg-accent-soft font-bold" : "font-medium hover:bg-surface"}`}
              >
                <span>{t(`nav.${s}`)}</span>
                {withValues && s !== "settings" && (
                  <span
                    className={`text-[12px] leading-4 font-semibold rounded-full px-2.5 py-1 tnum whitespace-nowrap ${current ? "bg-panel text-ink" : "bg-surface text-ink-2"}`}
                    data-testid={`nav-value-${s}`}
                  >
                    {value(s)}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
