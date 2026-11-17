import { useTranslation } from "react-i18next";
import type { Scene } from "../../../types/db";
import { Viewfinder } from "../../camera/Viewfinder";
import { RationScene } from "../../ration/RationScene";
import { LocationsScene, ScriptScene, ScriptsScene, ShootScene, TodayScene } from "../../content/ContentScenes";
import { useStage } from "../store";
import { BreakScene } from "./BreakScene";
import { SceneEmpty } from "./SceneEmpty";
import { SettingsScene } from "./SettingsScene";

/** Renders the current scene or the «Перерыв» screen. Stage 1: the camera viewfinder; stage 2: the ration; stage 3:
 *  today, scripts, script, shoot and locations. research (stage 4) is still an empty state. */
export function SceneView({ userName = "" }: { userName?: string }) {
  const { t } = useTranslation();
  const scene = useStage((s) => s.scene);
  const pause = useStage((s) => s.pause);

  if (pause) return <BreakScene pause={pause} />;
  if (scene === "settings") return <SettingsScene />;
  const s: Scene = scene;
  if (s === "camera") return <Viewfinder />;
  // SPEC §10.3: the ration scene always carries «Это не медицинская рекомендация».
  if (s === "ration") return <RationScene />;
  if (s === "today") return <TodayScene name={userName} />;
  if (s === "scripts") return <ScriptsScene />;
  if (s === "script") return <ScriptScene />;
  if (s === "shoot") return <ShootScene />;
  if (s === "locations") return <LocationsScene />;
  return <SceneEmpty key={s} title={t(`scene.${s}.title`)} text={t(`scene.${s}.empty`)} />;
}
