import { useTranslation } from "react-i18next";
import { SettingsPage } from "../../settings/SettingsPage";

/** The laptop's settings scene: the same page as in the phone's menu sheet (pocket Efi §16), in the stage's frame. */
export function SettingsScene() {
  const { t } = useTranslation();
  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-5 scene-in" aria-label={t("settings.title")}>
      <h1 className="t-title">{t("settings.title")}</h1>
      <SettingsPage />
    </section>
  );
}
