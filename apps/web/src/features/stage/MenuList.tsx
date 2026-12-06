// The phone's menu, variant Б (pocket Efi §16): a row per scene with what is inside, the phrase that opens it by
// voice and a live value; the current scene is lit. Phrases are hints, not buttons: the whole row is pressed.
import { useTranslation } from "react-i18next";
import { BarChart3, FileText, MapPin, Sun, Utensils, Zap, type LucideIcon } from "lucide-react";
import type { Scene } from "../../types/db";
import { useContent } from "../content/store";
import { useRation } from "../ration/store";
import { goToScene, useSceneValue } from "./NavList";
import { useStage } from "./store";

export const MENU_SCENES: Scene[] = ["task", "today", "scripts", "ration", "research", "locations"];

const ICONS: Partial<Record<Scene, LucideIcon>> = {
  task: Zap, today: Sun, scripts: FileText, ration: Utensils, research: BarChart3, locations: MapPin,
};

/** The dot on «Меню»: the menu was never opened on this device, or the day's topics came after the last opening. */
export function menuDot({ openedAt, topicsAt }: { openedAt: number | null; topicsAt: number | null }): boolean {
  return openedAt === null || (topicsAt !== null && topicsAt > openedAt);
}

export function MenuList() {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const sceneValue = useSceneValue();
  const places = useContent((s) => s.locations?.length ?? 0);
  // §10.3: with coaching off (after a risk) the ration is «Еда и вес», no norm
  const coaching = useRation((s) => s.view?.coaching ?? true);

  const value = (s: Scene): string | null => {
    if (s === "task") return null;
    if (s === "locations") return places ? t("menu.places", { count: places }) : null;
    return sceneValue(s);
  };

  return (
    <nav aria-label={t("nav.scenes")}>
      <ul className="flex flex-col gap-1.5">
        {MENU_SCENES.map((s) => {
          const current = scene === s;
          const Icon = ICONS[s] ?? Sun;
          const v = value(s);
          return (
            <li key={s}>
              <button
                type="button"
                aria-current={current ? "page" : undefined}
                onClick={() => goToScene(s)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[18px] text-left ${current ? "bg-accent-soft" : "bg-surface hover:bg-surface-2"}`}
                data-testid={`menu-scene-${s}`}
              >
                <span className="w-10 h-10 shrink-0 rounded-[13px] bg-panel text-ink inline-flex items-center justify-center" aria-hidden="true">
                  <Icon size={20} strokeWidth={1.75} />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[15.5px] font-bold" data-menu-title>{t(`menu.scene.${s}.title`)}</span>
                  <span className="block text-[12.5px] leading-[1.35] text-ink-3" data-menu-about>
                    {t(s === "ration" && !coaching ? "menu.scene.ration.about_neutral" : `menu.scene.${s}.about`)}
                  </span>
                  <span className="block text-[12.5px] leading-[1.35] italic text-accent-edge" data-menu-say>{t(`menu.scene.${s}.say`)}</span>
                </span>
                {v && (
                  <span
                    className={`text-[12px] leading-4 font-semibold rounded-full px-2.5 py-1 tnum whitespace-nowrap ${current ? "bg-panel text-ink" : "bg-panel text-ink-2"}`}
                    data-testid={`menu-value-${s}`}
                  >
                    {v}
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
