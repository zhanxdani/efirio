// Rows of the settings page (pocket Efi §16, the menu prototype's «Настройки»): a group is a heading and a card, a row
// is a title with a hint, a value and a chevron, or a switch. The page wears the stage's tokens; in the light menu
// sheet the wrapper `.on-light` turns them into the light layer's inks.
import type { ReactNode } from "react";
import { ChevronDown, ChevronRight, type LucideIcon } from "lucide-react";

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-[12px] font-bold tracking-[.12em] uppercase text-s-ink-3">{title}</h2>
      <div className="rounded-[22px] bg-stage-2 px-1.5 py-1 flex flex-col divide-y divide-stage-line">{children}</div>
    </section>
  );
}

function Icon({ icon: I }: { icon: LucideIcon }) {
  return (
    <span className="w-[34px] h-[34px] shrink-0 rounded-[11px] bg-stage-3 text-s-ink-2 inline-flex items-center justify-center" aria-hidden="true">
      <I size={18} strokeWidth={1.75} />
    </span>
  );
}

function Title({ title, hint }: { title: string; hint?: string }) {
  return (
    <span className="flex-1 min-w-0">
      <span className="block text-[15.5px] font-semibold" data-row-title>{title}</span>
      {hint && <span className="block text-[12.5px] leading-[1.35] text-s-ink-3">{hint}</span>}
    </span>
  );
}

const ROW = "w-full flex items-center gap-3 px-2.5 py-3 min-h-[56px] text-left";

/** A row that opens in place; the page keeps one open at a time. */
export function ArrowRow({ icon, title, hint, value, expanded, onToggle, children }: {
  icon: LucideIcon;
  title: string;
  hint?: string;
  value?: string;
  expanded: boolean;
  onToggle(): void;
  children?: ReactNode;
}) {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <div data-row>
      <button type="button" aria-expanded={expanded} onClick={onToggle} className={ROW}>
        <Icon icon={icon} />
        <Title title={title} hint={hint} />
        {value ? <span className="max-w-[45%] truncate text-[14px] font-semibold text-s-ink-3" data-row-value>{value}</span> : null}
        <Chevron size={18} strokeWidth={1.75} className="shrink-0 text-s-ink-3" aria-hidden="true" />
      </button>
      {expanded && children ? <div className="px-2.5 pb-4 pt-1">{children}</div> : null}
    </div>
  );
}

/** A switch row: it changes at once. */
export function SwitchRow({ icon, title, hint, checked, onChange, testId }: {
  icon: LucideIcon;
  title: string;
  hint?: string;
  checked: boolean;
  onChange(on: boolean): void;
  testId?: string;
}) {
  return (
    <label data-row className={`${ROW} cursor-pointer`}>
      <Icon icon={icon} />
      <Title title={title} hint={hint} />
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-5 h-5 shrink-0 accent-[var(--accent)]"
        data-testid={testId}
      />
    </label>
  );
}

/** A row whose body stands under its title (the accent circles). */
export function BlockRow({ icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <div data-row className="px-2.5 py-3 flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <Icon icon={icon} />
        <Title title={title} />
      </div>
      {children}
    </div>
  );
}

/** A link or an action row (the privacy policy, sign out, delete). */
export function ActionRow({ icon, title, href, onClick, danger, testId }: {
  icon: LucideIcon;
  title: string;
  href?: string;
  onClick?(): void;
  danger?: boolean;
  testId?: string;
}) {
  const body = (
    <>
      <Icon icon={icon} />
      <span className={`flex-1 min-w-0 text-[15.5px] font-semibold ${danger ? "text-s-danger" : ""}`} data-row-title>{title}</span>
      {href && <ChevronRight size={18} strokeWidth={1.75} className="shrink-0 text-s-ink-3" aria-hidden="true" />}
    </>
  );
  return href ? (
    <a data-row href={href} target="_blank" rel="noreferrer" className={ROW}>{body}</a>
  ) : (
    <button data-row type="button" onClick={onClick} className={ROW} data-testid={testId}>{body}</button>
  );
}
