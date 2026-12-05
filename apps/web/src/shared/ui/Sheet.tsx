import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";

/** Light bottom sheet over the stage (phone layout): menu and conversation. Esc and the scrim close it. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end">
      <div className="absolute inset-0 bg-black/45" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative sheet-in bg-panel text-ink rounded-t-[28px] max-h-[85dvh] flex flex-col outline-none pb-[env(safe-area-inset-bottom)] shadow-[0_-20px_40px_-20px_rgba(28,21,48,0.35)]"
      >
        <i className="mx-auto mt-2 w-10 h-1 rounded-full bg-surface-2" aria-hidden="true" />
        <header className="flex items-center justify-between px-5 pt-2 pb-2">
          <h2 className="font-display font-extrabold text-[18px] tracking-[-0.02em]">{title}</h2>
          <button type="button" aria-label={t("chat.close")} onClick={onClose} className="w-11 h-11 -mr-2 inline-flex items-center justify-center rounded-full bg-surface hover:bg-surface-2">
            <X size={20} strokeWidth={1.75} />
          </button>
        </header>
        <div className="overflow-y-auto px-5 pb-5">{children}</div>
      </div>
    </div>
  );
}
