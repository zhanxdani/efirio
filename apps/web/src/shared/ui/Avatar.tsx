/** The assistant's avatar: first letter on an accent circle (SPEC §11.7: accent is Efi's voice). */
export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const letter = [...(name.trim() || "Э")][0]!.toUpperCase();
  return (
    <span
      aria-hidden="true"
      className="inline-flex items-center justify-center rounded-full bg-accent text-on-accent font-display font-semibold shrink-0"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {letter}
    </span>
  );
}
