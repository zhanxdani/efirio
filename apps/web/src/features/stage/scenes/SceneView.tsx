import type { Scene } from "../../../types/db";
import { Viewfinder } from "../../camera/Viewfinder";
import { RationScene } from "../../ration/RationScene";
import { ResearchScene } from "../../research/ResearchScene";
import { LocationsScene, ScriptScene, ScriptsScene, ShootScene, TodayScene } from "../../content/ContentScenes";
import { useStage } from "../store";
import { BreakScene } from "./BreakScene";
import { SettingsScene } from "./SettingsScene";

/** Renders the current scene or the «Перерыв» screen. Stage 1: the camera viewfinder; stage 2: the ration; stage 3:
 *  today, scripts, script, shoot and locations; stage 4: research. */
export function SceneView({ userName = "" }: { userName?: string }) {
  const scene = useStage((s) => s.scene);
  const pause = useStage((s) => s.pause);

  if (pause) return <BreakScene pause={pause} />;
  if (scene === "settings") return <SettingsScene />;
  const s: Scene = scene;
  if (s === "camera") return <Viewfinder />;
  // SPEC §10.3: the ration scene always carries «Это не медицинская рекомендация».
  if (s === "ration") return <RationScene />;
  // TODO(spec): the pocket `task` scene gets its own view in task 9; until then it shows today.
  if (s === "today" || s === "task") return <TodayScene name={userName} />;
  if (s === "scripts") return <ScriptsScene />;
  if (s === "script") return <ScriptScene />;
  if (s === "shoot") return <ShootScene />;
  if (s === "locations") return <LocationsScene />;
  if (s === "research") return <ResearchScene />;
  // Every scene has its view now: a new one in SCENES fails the type check here.
  const unknown: never = s;
  return unknown;
}
