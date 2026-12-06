import { ChevronRight, Eye, Mic, Settings, Volume2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Sheet } from "../../shared/ui/Sheet";
import { useProfile, useSetWalkie } from "../auth/useProfile";
import { SettingsPage } from "../settings/SettingsPage";
import { useVoices } from "../settings/VoicePicker";
import { MenuList } from "./MenuList";
import { useStage } from "./store";

const ROW = "w-full flex items-center gap-3 px-3 py-2.5 min-h-[56px] text-left";

function Tile({ icon: I }: { icon: typeof Eye }) {
  return (
    <span className="w-9 h-9 shrink-0 rounded-[12px] bg-surface text-ink inline-flex items-center justify-center" aria-hidden="true">
      <I size={18} strokeWidth={1.75} />
    </span>
  );
}

function Text({ title, hint }: { title: string; hint?: string }) {
  return (
    <span className="flex-1 min-w-0">
      <span className="block text-[15px] font-semibold">{title}</span>
      {hint && <span className="block text-[12.5px] leading-[1.35] text-ink-3">{hint}</span>}
    </span>
  );
}

/** The quick settings under the scenes (pocket Efi §16): what is changed most often, and «Все настройки». */
function QuickSettings() {
  const { t } = useTranslation();
  const inFrame = useStage((s) => s.inFrame);
  const profile = useProfile().data;
  const setWalkie = useSetWalkie();
  const voices = useVoices().data ?? [];
  const voice = voices.find((v) => v.key === profile?.voice_key)?.label;
  const notSaved = () => useStage.getState().showToast(t("settings_page.not_saved"));
  return (
    <section className="mt-4">
      <h3 className="px-1 mb-2 text-[12px] font-bold tracking-[.12em] uppercase text-ink-3">{t("menu.quick")}</h3>
      <div className="rounded-[18px] bg-panel border border-line flex flex-col divide-y divide-line">
        <label className={`${ROW} cursor-pointer`}>
          <Tile icon={Eye} />
          <Text title={t("settings_page.row.in_frame")} hint={t("settings_page.row.in_frame_hint")} />
          <input
            type="checkbox"
            role="switch"
            checked={inFrame}
            onChange={(e) => useStage.getState().setInFrame(e.target.checked)}
            className="w-5 h-5 shrink-0 accent-[var(--accent)]"
          />
        </label>
        <label className={`${ROW} cursor-pointer`}>
          <Tile icon={Mic} />
          <Text title={t("settings_page.row.walkie")} hint={t("settings_page.row.walkie_hint")} />
          <input
            type="checkbox"
            role="switch"
            checked={profile?.walkie_mode ?? false}
            onChange={(e) => setWalkie.mutate(e.target.checked, { onError: notSaved })}
            className="w-5 h-5 shrink-0 accent-[var(--accent)]"
          />
        </label>
        <button type="button" className={ROW} onClick={() => useStage.getState().openMenu("settings", "voice")}>
          <Tile icon={Volume2} />
          <Text title={t("menu.voice")} />
          {voice && <span className="text-[14px] font-semibold text-ink-3">{voice}</span>}
          <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-ink-3" aria-hidden="true" />
        </button>
      </div>
      <button
        type="button"
        className={`${ROW} mt-2 rounded-[18px] bg-surface hover:bg-surface-2`}
        onClick={() => useStage.getState().openMenu("settings")}
      >
        <Tile icon={Settings} />
        <Text title={t("menu.all")} hint={t("menu.all_hint")} />
        <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-ink-3" aria-hidden="true" />
      </button>
    </section>
  );
}

/** The phone's menu sheet (pocket Efi §16, variant Б): the scenes with phrases, quick settings, and the settings page
 *  in the same sheet («‹» back to the menu, ✕ closes). */
export function MenuSheet() {
  const { t } = useTranslation();
  const open = useStage((s) => s.menuOpen);
  const page = useStage((s) => s.menuPage);
  const row = useStage((s) => s.settingsRow);
  const close = () => useStage.getState().setMenuOpen(false);

  if (page === "settings") {
    return (
      <Sheet open={open} onClose={close} title={t("settings.title")} onBack={() => useStage.getState().openMenu("menu")} backLabel={t("menu.back")}>
        {/* the page wears the stage's tokens; here they take the light layer's inks */}
        <div className="on-light pt-1">
          <SettingsPage key={row ?? ""} open={row ?? undefined} />
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet open={open} onClose={close} title={t("nav.menu")}>
      <p className="mb-3 flex items-center gap-2 rounded-[14px] bg-accent-soft px-3 py-2.5 text-[13.5px] leading-[1.35]">
        <Mic size={16} strokeWidth={1.75} className="shrink-0" aria-hidden="true" />
        {t("menu.hint")}
      </p>
      <MenuList />
      <QuickSettings />
    </Sheet>
  );
}
