import { useTranslation } from "react-i18next";
import { useMemoryHint } from "../conversation/useMemoryHint";
import { useChat } from "../conversation/store";

/**
 * The line under the scene: Efi's current sentence (F-13), else the usual prompt. After an answer, while the blogger
 * has fewer than 3 facts, a small grey hint says that Efi can remember (design §2a); it is hidden while Efi thinks.
 */
export function StageSubtitle() {
  const { t } = useTranslation();
  const subtitle = useChat((s) => s.subtitle);
  const busy = useChat((s) => s.busy);
  const hint = useMemoryHint() && !busy;
  if (subtitle) {
    return (
      <span className="flex flex-col gap-1">
        <p className="subtitle" aria-live="polite"><span>{subtitle}</span></p>
        {hint && <p className="t-small text-s-ink-3" data-testid="memory-hint">{t("chat.memory_hint")}</p>}
      </span>
    );
  }
  return hint
    ? <p className="t-small text-s-ink-3" data-testid="memory-hint">{t("chat.memory_hint")}</p>
    : <p className="t-small text-s-ink-3">{t("chat.subtitle_empty")}</p>;
}
