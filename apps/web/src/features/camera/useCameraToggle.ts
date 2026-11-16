import { useStage } from "../stage/store";
import { startCamera, stopCamera, useCamera } from "./camera";

/** The camera button (F-23, F-26): on opens the viewfinder scene, off is one press. */
export async function toggleCamera(): Promise<void> {
  if (useCamera.getState().on) {
    stopCamera();
    return;
  }
  useStage.getState().setScene("camera");
  await startCamera();
}
