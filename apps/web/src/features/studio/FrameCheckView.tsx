// «Проверь кадр» (design §6–§7): Efi's line and the checks from one frame, the room noise from the laptop, and how
// to set the phone up. The marks on the mirror are in Mirror.tsx. Texts of the checks come from the model only.
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { QUIET_LEVEL, runFrameCheck } from "./frameCheck";
import { pct } from "./pct";
import { useStudio } from "./store";

function CheckRow({ ok, title, note, children }: { ok: boolean; title: string; note: string; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <li className={`studio-ck ${ok ? "" : "warn"}`} data-testid="check-row" data-ok={String(ok)}>
      <span className="studio-ck-ic" aria-hidden="true">{ok ? "✓" : "!"}</span>
      <div className="min-w-0 flex-1">
        <b>{title}<span className="sr-only"> — {t(ok ? "studio.check_view.ok" : "studio.check_view.fix")}</span></b>
        <small>{note}</small>
        {children}
      </div>
    </li>
  );
}

/** A laptop in front, the phone right next to the text, its camera at eye level (as in the prototype). */
function HowPicture({ left }: { left: boolean }) {
  return (
    <svg className="studio-how" viewBox="0 0 270 170" aria-hidden="true" style={left ? { transform: "scaleX(-1)" } : undefined}>
      <rect x="20" y="40" width="150" height="95" rx="8" fill="#1c1530" />
      <rect x="28" y="48" width="134" height="79" rx="4" fill="var(--accent)" opacity=".25" />
      <rect x="40" y="62" width="80" height="7" rx="3" fill="#fff" />
      <rect x="40" y="76" width="100" height="7" rx="3" fill="#fff" opacity=".6" />
      <rect x="40" y="90" width="70" height="7" rx="3" fill="#fff" opacity=".35" />
      <path d="M10 140 h170 l-12 12 h-146z" fill="#3e3557" />
      <rect x="188" y="30" width="44" height="80" rx="9" fill="#1c1530" />
      <circle cx="210" cy="40" r="4" fill="var(--accent)" />
      <rect x="207" y="110" width="6" height="40" fill="#6b6385" />
      <path d="M190 152 h40" stroke="#6b6385" strokeWidth="5" strokeLinecap="round" />
      <path d="M130 66 C150 50 170 42 200 40" fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeDasharray="5 5" />
    </svg>
  );
}

export function FrameCheckView() {
  const { t } = useTranslation();
  const check = useStudio((s) => s.check);
  const noise = useStudio((s) => s.noise);
  const mic = useStudio((s) => s.settings.mic && !s.micBlocked);
  const left = useStudio((s) => s.settings.phoneSide === "left");
  const running = check.state === "running";

  const line =
    check.state === "running" ? t("studio.check_view.running")
    : check.state === "done" && check.result ? check.result.summary
    : check.state === "failed" ? t(check.error === "rate_limited" ? "studio.check_view.rate_limited" : "studio.check_view.failed")
    : null;
  const quiet = noise !== null && noise < QUIET_LEVEL;

  return (
    <div className="studio-checkview">
      <div className="panel-card studio-check-card studio-check-main">
        <h2 className="studio-h">{t("studio.check_view.title")}</h2>
        <div className="studio-check-scroll">
        {line && <p className={`studio-bubble ${check.state === "failed" ? "warn" : ""}`} aria-live="polite">{line}</p>}
        <ul className="studio-cks">
          {check.state === "done" && check.result?.checks.map((c) => (
            <CheckRow key={c.key} ok={c.ok} title={t(`studio.check_view.${c.key}`)} note={c.note} />
          ))}
          {mic && noise !== null && (
            <CheckRow ok={quiet} title={t("studio.check_view.quiet")} note={t(quiet ? "studio.check_view.quiet_note" : "studio.check_view.noisy")}>
              <div className="studio-meter" data-testid="noise-meter" aria-hidden="true">
                <i style={{ width: pct(Math.min(1, noise / (QUIET_LEVEL * 2))) }} />
              </div>
            </CheckRow>
          )}
        </ul>
        </div>
        <div className="studio-acts">
          <Button onClick={() => useStudio.getState().startTake(Date.now())}>{t("studio.start_take")}</Button>
          <Button variant="light" disabled={running} onClick={() => void runFrameCheck()}>{t("studio.check_view.again")}</Button>
        </div>
      </div>
      <aside className="panel-card studio-check-card studio-tips">
        <h3 className="studio-h studio-h-sm">{t("studio.check_view.how")}</h3>
        <HowPicture left={left} />
        <p className="studio-sub">{t("studio.check_view.tip_phone")}</p>
        <div className="studio-ck"><div><b>{t("studio.check_view.tip_light_title")}</b><small>{t("studio.check_view.tip_light")}</small></div></div>
        <div className="studio-ck"><div><b>{t("studio.check_view.tip_glow_title")}</b><small>{t("studio.check_view.tip_glow")}</small></div></div>
        <div className="flex-1" />
        <p className="studio-sub">{t("studio.check_view.private")}</p>
      </aside>
    </div>
  );
}
