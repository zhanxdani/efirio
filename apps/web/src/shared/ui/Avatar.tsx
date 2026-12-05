/** The assistant's avatar: first letter on an accent circle inside the landing's ring (SPEC §11.7: accent is Efi's voice). */
export function Avatar({ name, size = 44 }: { name: string; size?: number }) {
  const letter = [...(name.trim() || "Э")][0]!.toUpperCase();
  const core = Math.round(size * 0.72);
  return (
    <span aria-hidden="true" className="ava-ring inline-flex items-center justify-center rounded-full shrink-0" style={{ width: size, height: size }}>
      <span
        className="ava-core inline-flex items-center justify-center rounded-full font-display font-bold"
        style={{ width: core, height: core, fontSize: core * 0.44 }}
      >
        {letter}
      </span>
    </span>
  );
}
