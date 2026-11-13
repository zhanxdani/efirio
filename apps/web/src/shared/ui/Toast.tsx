import { useEffect } from "react";
import { useStage } from "../../features/stage/store";

export function Toast() {
  const text = useStage((s) => s.toast);
  const show = useStage((s) => s.showToast);
  useEffect(() => {
    if (!text) return;
    const id = setTimeout(() => show(null), 4000);
    return () => clearTimeout(id);
  }, [text, show]);
  if (!text) return null;
  return (
    <div role="status" className="absolute left-4 right-4 bottom-[92px] z-30 rounded-[12px] bg-stage-3 text-s-ink px-4 py-3 t-small scene-in">
      {text}
    </div>
  );
}
