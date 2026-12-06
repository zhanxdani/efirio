import { useTranslation } from "react-i18next";
import { SettingsPage } from "../../settings/SettingsPage";
import { useStage } from "../store";

/** The laptop's settings scene: the same page as in the phone's menu sheet (pocket Efi §16), in the stage's frame,
 *  open on the row asked for («Изменить список» → the competitors). */
export function SettingsScene() {
  const { t } = useTranslation();
  const row = useStage((s) => s.settingsRow);
  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-5 scene-in" aria-label={t("settings.title")}>
      <h1 className="t-title">{t("settings.title")}</h1>
      <SettingsPage key={row ?? ""} open={row ?? undefined} />
    </section>
  );
}
