// The assistant's name and how Efi calls the blogger (pocket Efi §16): 1–40 characters, the same check as the
// server's (migration 0019); a wrong length is said under the field and nothing is sent.
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../shared/ui/Button";
import { NAME_MAX, type ProfilePatch, type Tone } from "../auth/useProfile";

const FIELD = "w-full min-h-[44px] rounded-[12px] bg-stage px-3 text-s-ink placeholder:text-s-ink-3";

export function NameField({ label, initial, onSave }: { label: string; initial: string; onSave(name: string): void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    const name = value.trim();
    if (!name || name.length > NAME_MAX) return setError(true);
    setError(false);
    setValue(name);
    onSave(name);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-label={label}
        aria-invalid={error}
        className={FIELD}
      />
      {error && <p className="t-small text-s-danger" role="alert">{t("settings_page.name_error", { max: NAME_MAX })}</p>}
      <Button type="submit" className="self-start">{t("settings_page.name_save")}</Button>
    </form>
  );
}

export const TONES: Tone[] = ["strict", "friendly", "sarcastic"];

/** The character (F-8): three options; the server reads profiles.tone into Efi's instruction. */
export function TonePicker({ value, onChange }: { value: Tone; onChange(patch: ProfilePatch): void }) {
  const { t } = useTranslation();
  return (
    <div role="radiogroup" aria-label={t("settings_page.row.tone")} className="flex flex-col gap-1">
      {TONES.map((tone) => (
        <label key={tone} className="flex items-center gap-3 min-h-[44px] px-3 rounded-[12px] bg-stage cursor-pointer">
          <input
            type="radio"
            name="tone"
            checked={value === tone}
            onChange={() => onChange({ tone })}
            className="w-5 h-5 accent-[var(--accent)]"
          />
          <span>{t(`settings_page.tone.${tone}`)}</span>
        </label>
      ))}
    </div>
  );
}
