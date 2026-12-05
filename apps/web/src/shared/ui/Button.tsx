import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "light" | "ink";

// 3D buttons as on the landing (decision of 05.12.2026): an edge below, the button sinks onto it when pressed.
const base =
  "b3d inline-flex items-center justify-center gap-2 rounded-full font-semibold min-h-[44px] px-5 select-none disabled:opacity-50 disabled:cursor-not-allowed";
const variants: Record<Variant, string> = {
  // the one main button of a scene: accent fill, 52 px (SPEC §11.7)
  primary: "b3d-accent bg-accent text-on-accent font-bold min-h-[52px] px-6 hover:brightness-105",
  secondary: "b3d-dark bg-stage-2 text-s-ink hover:bg-stage-3 active:bg-stage-3",
  light: "bg-panel text-ink border border-line hover:bg-surface",
  // a dark button on light ground: «Войти через Telegram»
  ink: "b3d-dark bg-ink text-white font-bold min-h-[56px] hover:brightness-125",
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
