import { useTranslation } from "react-i18next";
import type { Scene } from "../../../types/db";
import { Viewfinder } from "../../camera/Viewfinder";
import { RationScene } from "../../ration/RationScene";
import { useStage } from "../store";
import { BreakScene } from "./BreakScene";
import { SceneEmpty } from "./SceneEmpty";
import { SettingsScene } from "./SettingsScene";

/** Renders the current scene or the «Перерыв» screen. Stage 1: the camera viewfinder; stage 2: the ration; the other
 *  scenes are still empty states. */
export function SceneView() {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const pause = useStage((s) => s.pause);

  if (pause) return <BreakScene pause={pause} />;
  if (scene === "settings") return <SettingsScene />;
  const s: Scene = scene;
  if (s === "camera") return <Viewfinder />;
  // SPEC §10.3: the ration scene always carries «Это не медицинская рекомендация».
  if (s === "ration") return <RationScene />;
  return <SceneEmpty key={s} title={t(`scene.${s}.title`)} text={t(`scene.${s}.empty`)} />;
}
