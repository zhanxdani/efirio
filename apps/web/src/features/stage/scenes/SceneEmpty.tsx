import type { ReactNode } from "react";

/** Title and the empty state of a scene (SPEC §11.4 «Пустое состояние»). */
export function SceneEmpty({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <section className="px-5 pt-4 pb-6 flex flex-col gap-3 scene-in" aria-label={title}>
      <h1 className="t-title">{title}</h1>
      <p className="t-body text-s-ink-2">{text}</p>
      {children}
    </section>
  );
}
