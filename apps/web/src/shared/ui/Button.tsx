import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "light";

const base =
  "inline-flex items-center justify-center gap-2 rounded-full font-semibold min-h-[44px] px-5 select-none transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
const variants: Record<Variant, string> = {
  // the one main button of a scene: accent fill, 52 px (SPEC §11.7)
  primary: "bg-accent text-on-accent min-h-[52px] hover:brightness-95 active:brightness-90",
  secondary: "bg-stage-2 text-s-ink hover:bg-stage-3 active:bg-stage-3",
  light: "bg-surface text-ink hover:bg-surface-2 active:bg-surface-2",
};

type CommonProps = { variant?: Variant; className?: string; children?: ReactNode };
type ButtonProps = CommonProps & { as?: "button" } & ButtonHTMLAttributes<HTMLButtonElement>;
type AnchorProps = CommonProps & { as: "a" } & AnchorHTMLAttributes<HTMLAnchorElement>;

export function Button(props: ButtonProps | AnchorProps) {
  const { variant = "primary", className = "", children } = props;
  const cls = `${base} ${variants[variant]} ${className}`;
  if (props.as === "a") {
    const { as: _as, variant: _v, className: _c, children: _ch, ...rest } = props;
    return <a className={cls} {...rest}>{children}</a>;
  }
  const { as: _as, variant: _v, className: _c, children: _ch, type, ...rest } = props;
  return <button type={type ?? "button"} className={cls} {...rest}>{children}</button>;
}
