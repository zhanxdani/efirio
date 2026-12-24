import { useTranslation } from "react-i18next";
import { useSkyPhase } from "../shared/lib/sky";
import { Button } from "../shared/ui/Button";
import { Logo } from "../shared/ui/Logo";
import { Sky } from "../shared/ui/Sky";

/** Telegram opened Lefiria, but its own script or launch data did not come (F-4c). The app is not started as if it
 *  were a browser: one more try reloads the page with the same address. */
export function TelegramUnavailable() {
  const { t } = useTranslation();
  const phase = useSkyPhase();
  return (
    <div className={`relative min-h-dvh ${phase === "night" ? "night" : ""}`}>
      <Sky phase={phase} wide={false} />
      <main className="relative z-10 min-h-dvh mx-auto w-full max-w-[440px] flex flex-col px-5 pt-[calc(var(--safe-top)+20px)] pb-[calc(var(--safe-bottom)+20px)]">
        <div className="on-sky">
          <Logo className="text-[22px]" />
        </div>
        <div className="panel-card text-ink p-5 mt-6 flex flex-col gap-4">
          <p role="alert" className="t-body">{t("auth.tg_unavailable")}</p>
          <Button onClick={() => window.location.reload()}>{t("auth.tg_retry")}</Button>
        </div>
      </main>
    </div>
  );
}
