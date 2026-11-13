import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ACCENT_SWATCH } from "../../shared/lib/accent";
import { ACCENTS, type Accent } from "../../types/db";

/** Six accent colours (SPEC §11.7). A radio group: the name is spoken, not only coloured. */
export function AccentPicker({ value, onChange }: { value: Accent; onChange: (a: Accent) => void }) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label={t("accent.picker")} className="flex flex-wrap gap-3">
      {ACCENTS.map((a) => {
        const selected = a === value;
        return (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={t(`accent.${a}`)}
            title={t(`accent.${a}`)}
            onClick={() => onChange(a)}
            className={`w-11 h-11 rounded-full inline-flex items-center justify-center ${selected ? "ring-2 ring-s-ink ring-offset-2 ring-offset-stage" : ""}`}
            style={{ background: ACCENT_SWATCH[a], color: a === "cobalt" || a === "violet" ? "#fff" : "#111" }}
            data-accent-option={a}
          >
            {selected && <Check size={20} strokeWidth={2} aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}
