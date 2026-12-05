import { Eye } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Sheet } from "../../shared/ui/Sheet";
import { NavList } from "./NavList";
import { useStage } from "./store";

/** The phone's scene menu with «В кадре» (SPEC §11.3). */
export function MenuSheet() {
  const { t } = useTranslation();
  const open = useStage((s) => s.menuOpen);
  const setMenuOpen = useStage((s) => s.setMenuOpen);
  const inFrame = useStage((s) => s.inFrame);
  const setInFrame = useStage((s) => s.setInFrame);
  return (
    <Sheet open={open} onClose={() => setMenuOpen(false)} title={t("nav.menu")}>
      <NavList withValues={false} />
      <button
        type="button"
        aria-pressed={inFrame}
        onClick={() => setInFrame(!inFrame)}
        className="mt-3 w-full min-h-[46px] px-3 rounded-[14px] flex items-center justify-between font-medium bg-surface hover:bg-surface-2"
      >
        <span className="inline-flex items-center gap-2"><Eye size={18} strokeWidth={1.75} aria-hidden="true" />{t("plan.in_frame")}</span>
        <span className="t-small text-ink-3">{inFrame ? t("plan.in_frame_on") : t("plan.in_frame_off")}</span>
      </button>
    </Sheet>
  );
}
