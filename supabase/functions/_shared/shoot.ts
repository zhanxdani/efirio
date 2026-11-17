// Teleprompter commands by voice (SPEC F-42, F-43). In mode=shoot the server looks only for these words.
export type ShootCommand = "next" | "back" | "stop" | "shot";

const RULES: [ShootCommand, RegExp][] = [
  // «снято» first: «снято, дальше» means the take is done.
  ["shot", /(^|[^а-яё])(снято|снял[аи]?|готово)([^а-яё]|$)/],
  ["back", /(^|[^а-яё])(назад|предыдущ\S*|верни\S*|вернись)([^а-яё]|$)/],
  ["next", /(^|[^а-яё])(дальше|далее|следующ\S*|вперёд|вперед|поехали)([^а-яё]|$)/],
  ["stop", /(^|[^а-яё])(стоп|хватит|выход|закончи\S*|останови\S*)([^а-яё]|$)/],
];

/** The command in a short phrase, or null. Long phrases are the video's own speech, not commands. */
export function matchCommand(text: string): ShootCommand | null {
  const t = text.toLowerCase().replace(/ё/g, "е").trim();
  if ([...t].length > 40) return null;
  for (const [cmd, re] of RULES) if (re.test(t)) return cmd;
  return null;
}
