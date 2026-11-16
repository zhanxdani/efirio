import { useTranslation } from "react-i18next";
import type { Scene } from "../../../types/db";
import { Viewfinder } from "../../camera/Viewfinder";
import { useStage } from "../store";
import { BreakScene } from "./BreakScene";
import { SceneEmpty } from "./SceneEmpty";
import { SettingsScene } from "./SettingsScene";

/** Renders the current scene or the «Перерыв» screen. Stage 1: the camera viewfinder; the other scenes are still empty states. */
export function SceneView() {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const pause = useStage((s) => s.pause);

  if (pause) return <BreakScene pause={pause} />;
  if (scene === "settings") return <SettingsScene />;
  const s: Scene = scene;
  if (s === "camera") return <Viewfinder />;
  if (s === "ration") {
    // SPEC §10.3: the ration scene always carries this line.
    return (
      <SceneEmpty key={s} title={t("scene.ration.title")} text={t("scene.ration.empty")}>
        <p className="t-small text-s-ink-3">{t("scene.ration.disclaimer")}</p>
      </SceneEmpty>
    );
  }
  return <SceneEmpty key={s} title={t(`scene.${s}.title`)} text={t(`scene.${s}.empty`)} />;
}
