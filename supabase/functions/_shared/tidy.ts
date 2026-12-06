// Cleaning what the blogger said before it is stored (facts F-54, ideas — pocket Efi §6).

/** Spaces collapsed, quotes at the edges dropped. */
export function tidyPhrase(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().replace(/^["'«„“”]+|["'»“”]+$/g, "").trim();
}
