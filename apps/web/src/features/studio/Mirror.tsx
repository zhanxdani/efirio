// The mirror (design §2): the laptop camera in a phone-shaped frame, mirrored and cut to 9:16. Nothing is recorded.
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { startCamera, useCamera } from "../camera/camera";
import { cellCentre } from "./pct";
import { useStudio } from "./store";

const ICON = "#1c1530";

/** Where Reels covers the frame: the icon column on the right and the bottom 24 % under the caption. */
function ReelsZones() {
  const { t } = useTranslation();
  return (
    <div className="studio-zones" data-testid="reels-zones" aria-hidden="true">
      <div className="studio-zones-side">
        <span><svg viewBox="0 0 24 24"><path d="M12 21s-7-4.5-9.5-9A5.5 5.5 0 0 1 12 6a5.5 5.5 0 0 1 9.5 6c-2.5 4.5-9.5 9-9.5 9z" fill={ICON} /></svg></span>
        <span><svg viewBox="0 0 24 24"><path d="M4 5h16v11H8l-4 4z" fill={ICON} /></svg></span>
        <span><svg viewBox="0 0 24 24"><path d="M3 11l18-8-6 18-3-7z" fill={ICON} /></svg></span>
        <span><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="2" fill={ICON} /><circle cx="12" cy="12" r="2" fill={ICON} /><circle cx="19" cy="12" r="2" fill={ICON} /></svg></span>
      </div>
      <span className="studio-zones-tag">{t("studio.zones_tag")}</span>
      <div className="studio-zones-bottom"><i style={{ width: "80%" }} /><i style={{ width: "55%" }} /></div>
    </div>
  );
}

/** «Проверь кадр»: the thirds and a mark in the middle of each cell the model named, green for «хорошо», amber for
 *  «поправь». The frame Efi saw was flipped as the mirror is, so the cells are the mirror's own. */
function CheckMarks() {
  const { t } = useTranslation();
  const checks = useStudio((s) => (s.phase === "check" && s.check.state === "done" ? s.check.result?.checks ?? null : null));
  if (!checks) return null;
  return (
    <>
      <div className="studio-thirds" aria-hidden="true" />
      {checks.filter((c) => c.cell !== null).map((c, i, all) => {
        const cell = c.cell ?? 0;
        // A label stays inside its own cell; two marks in one cell stand one under the other.
        const below = all.slice(0, i).filter((o) => o.cell === cell).length;
        return (
          <div
            key={c.key}
            className={`studio-pin ${c.ok ? "" : "warn"}`}
            data-testid="pin"
            data-cell={cell}
            data-ok={String(c.ok)}
            style={{ ...cellCentre(cell), marginTop: below ? `${below * 52}px` : undefined }}
          >
            <i /><span>{t(`studio.check_view.${c.key}`)}</span>
          </div>
        );
      })}
    </>
  );
}

export function Mirror() {
  const { t } = useTranslation();
  const camera = useStudio((s) => s.settings.camera);
  const zones = useStudio((s) => s.settings.zones);
  const take = useStudio((s) => s.take);
  const on = useCamera((s) => s.on);
  const stream = useCamera((s) => s.stream);
  const error = useCamera((s) => s.error);
  const video = useRef<HTMLVideoElement>(null);
  const live = camera && on && stream !== null;

  useEffect(() => {
    if (video.current) video.current.srcObject = live ? stream : null;
  }, [live, stream]);

  const turnOn = () => {
    // Off: the switch turns it on (the studio starts the camera). On but refused: ask again.
    if (!camera) useStudio.getState().setSetting("camera", true);
    void startCamera();
  };
  const offText = !camera ? t("studio.camera_off") : error === "denied" ? t("studio.camera_denied") : error ? t("studio.camera_unavailable") : null;

  return (
    <section className="studio-side" data-testid="mirror" aria-label={t("studio.mirror")}>
      <div className="studio-phone">
        <div className="studio-notch" />
        {live ? <video ref={video} autoPlay muted playsInline /> : (
          <div className="studio-phone-off">
            {offText && <p>{offText}</p>}
            {offText && <button type="button" className="studio-toggle" onClick={turnOn}>{t("studio.camera_on")}</button>}
          </div>
        )}
        <div className="studio-phone-top">
          <span className="studio-chip">{t("studio.mirror")}</span>
          <span className="studio-chip studio-chip-acc">{t("studio.take", { n: take })}</span>
        </div>
        {zones && <ReelsZones />}
        {live && <CheckMarks />}
      </div>
      <p className="studio-cap">{t("studio.mirror_cap")}</p>
    </section>
  );
}
