import { useTranslation } from "react-i18next";
import { useAuth } from "../../auth/AuthProvider";
import { useProfile, useSetAccent } from "../../auth/useProfile";
import { AccentPicker } from "../../settings/AccentPicker";
import { Button } from "../../../shared/ui/Button";
import { isAccent } from "../../../types/db";
import { readStoredAccent } from "../../../shared/lib/accent";

export function SettingsScene() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const profile = useProfile();
  const setAccent = useSetAccent();
  const current = isAccent(profile.data?.accent) ? profile.data!.accent : readStoredAccent() ?? "lime";
  const name = profile.data?.display_name ?? profile.data?.first_name ?? "";
  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-6 scene-in" aria-label={t("settings.title")}>
      <h1 className="t-title">{t("settings.title")}</h1>
      <div>
        <h2 className="font-semibold mb-1">{t("settings.profile")}</h2>
        {name && <p className="t-body text-s-ink-2">{t("settings.name")}: {name}</p>}
        {profile.data && <p className="t-body text-s-ink-2">{t("settings.assistant")}: {profile.data.assistant_name}</p>}
      </div>
      <div>
        <h2 className="font-semibold mb-1">{t("settings.accent")}</h2>
        <p className="t-small text-s-ink-3 mb-3">{t("settings.accent_hint")}</p>
        <AccentPicker value={current} onChange={(a) => setAccent.mutate(a)} />
      </div>
      <Button variant="secondary" onClick={() => void signOut()} className="self-start">{t("settings.sign_out")}</Button>
    </section>
  );
}
