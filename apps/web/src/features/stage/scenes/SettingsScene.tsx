import { useTranslation } from "react-i18next";
import { useProfile, useSetAccent, useSetWalkie } from "../../auth/useProfile";
import { AccentPicker } from "../../settings/AccentPicker";
import { isAccent } from "../../../types/db";
import { DEFAULT_ACCENT, readStoredAccent } from "../../../shared/lib/accent";
import { NutritionForm } from "../../ration/forms";
import { AccountSection } from "../../settings/AccountSection";
import { ContentProfileForm } from "../../settings/ContentProfileForm";
import { DaySummaries } from "../../settings/DaySummaries";
import { MemoryFacts } from "../../settings/MemoryFacts";
import { CompetitorsForm } from "../../research/ResearchScene";
import { saveNutrition, useRation } from "../../ration/store";

export function SettingsScene() {
  const { t } = useTranslation();
  const profile = useProfile();
  const setAccent = useSetAccent();
  const setWalkie = useSetWalkie();
  const walkie = profile.data?.walkie_mode ?? false;
  const current = isAccent(profile.data?.accent) ? profile.data!.accent : readStoredAccent() ?? DEFAULT_ACCENT;
  const name = profile.data?.display_name ?? profile.data?.first_name ?? "";
  const nutrition = useRation((s) => s.profile);
  const coaching = useRation((s) => s.view?.coaching ?? true);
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
      <div>
        <h2 className="font-semibold mb-3">{t("settings.content")}</h2>
        <ContentProfileForm />
      </div>
      <div>
        <h2 className="font-semibold mb-3">{t("settings.competitors")}</h2>
        <CompetitorsForm />
      </div>
      <div>
        <h2 className="font-semibold mb-1">{t("settings.voice")}</h2>
        <label className="flex items-start gap-3 min-h-[44px] cursor-pointer">
          <input
            type="checkbox"
            role="switch"
            checked={walkie}
            onChange={(e) => setWalkie.mutate(e.target.checked)}
            className="mt-1 w-5 h-5 accent-[var(--accent)] shrink-0"
          />
          <span>
            <span className="block">{t("settings.walkie")}</span>
            <span className="block t-small text-s-ink-3">{t("settings.walkie_hint")}</span>
          </span>
        </label>
      </div>
      <div>
        <h2 className="font-semibold mb-3">{t("settings.ration")}</h2>
        {/* §10.3: coaching comes back only here */}
        <label className="flex items-start gap-3 min-h-[44px] cursor-pointer mb-3">
          <input
            type="checkbox"
            role="switch"
            checked={coaching}
            onChange={(e) => void saveNutrition({ coaching: e.target.checked }).catch(() => {})}
            className="mt-1 w-5 h-5 accent-[var(--accent)] shrink-0"
            data-testid="coaching-switch"
          />
          <span>
            <span className="block">{t("ration.form.coaching")}</span>
            <span className="block t-small text-s-ink-3">{t("ration.form.coaching_hint")}</span>
          </span>
        </label>
        <NutritionForm initial={nutrition} />
      </div>
      <MemoryFacts />
      <DaySummaries />
      <AccountSection />
    </section>
  );
}
