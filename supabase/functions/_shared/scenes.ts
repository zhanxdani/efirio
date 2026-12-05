// Scenes (SPEC §11.4). The server may open any of them with the show_scene tool.
export const SCENES = ["today", "task", "camera", "ration", "research", "scripts", "script", "locations", "shoot", "settings"] as const;
export type Scene = typeof SCENES[number];

export function isScene(v: unknown): v is Scene {
  return typeof v === "string" && (SCENES as readonly string[]).includes(v);
}
