import { useTranslation } from "react-i18next";
import { Button } from "../../../shared/ui/Button";
import type { Scene } from "../../../types/db";
import { useStage } from "../store";
import { BreakScene } from "./BreakScene";
import { SceneEmpty } from "./SceneEmpty";
import { SettingsScene } from "./SettingsScene";

/** Renders the current scene or the «Перерыв» screen. Stage 0 has only the empty state of every scene. */
export function SceneView() {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const pause = useStage((s) => s.pause);
  const showToast = useStage((s) => s.showToast);

  if (pause) return <BreakScene pause={pause} />;
  if (scene === "settings") return <SettingsScene />;
  const s: Scene = scene;
  if (s === "camera") {
    return (
      <SceneEmpty key={s} title={t("scene.camera.title")} text={t("scene.camera.empty")}>
        <Button onClick={() => showToast(t("camera.coming"))} className="self-start">{t("scene.camera.enable")}</Button>
      </SceneEmpty>
    );
  }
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
