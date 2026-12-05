// Smarter Efi (05.12.2026), live: dialogues of `talk-cases.ts` through the real voice-turn handler and the real Claude
// Haiku 5.5. The store is in memory (no Supabase, no voice): only the model is paid, about $0.07 for the whole set.
//   cd supabase/functions && deno run --allow-net --allow-env --allow-read --allow-write _eval/talk.ts --yes
// Only on the owner's yes. Writes docs/stages/smarter-efi-talk.md: every dialogue word for word and the counts.
// Goals (design «Проверка»): at most 10% of replies open like one of the three before; the son's name is used.
import { createMockWriter } from "../_shared/content.ts";
import { mockTg } from "../_shared/telegram.ts";
import { createLiveLlm, LIVE_MODEL } from "../_shared/claude-live.ts";
import { createMockStt } from "../_shared/speech.ts";
import { MemoryStore, parseSse } from "../_shared/testing.ts";
import type { NutritionRow } from "../_shared/types.ts";
import { handleVoiceTurn } from "../voice-turn/handler.ts";
import { TALK_CASES } from "./talk-cases.ts";

export const REPEAT_GOAL = 0.1;
const LOOK_BACK = 3;

/** The first three words: lower case, ё as е, no punctuation. */
export function openingWords(text: string): string[] {
  return (text.toLowerCase().replace(/ё/g, "е").match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 3);
}

function repeats(replies: string[]): number {
  const opens = replies.map((r) => openingWords(r).join(" "));
  return opens.filter((o, i) => o !== "" && opens.slice(Math.max(0, i - LOOK_BACK), i).includes(o)).length;
}

/** Share of replies that open with the same three words as one of the three previous replies. */
export function repeatedOpenings(replies: string[]): number {
  return replies.length ? repeats(replies) / replies.length : 0;
}

export function nameUsed(answer: string): boolean {
  return /алихан/i.test(answer);
}

const FULL: NutritionRow = {
  sex: "female", birth_year: 1996, height_cm: 165, weight_kg: 70, activity: "light", goal_weight_kg: 62, goal_date: "2027-06-01",
  daily_kcal: 1640, coaching: true,
};

interface Dialogue {
  name: string;
  tone: string;
  turns: { text: string; answer: string; tools: string }[];
  repeated: number;
  facts: string[];
  nameOk: boolean | null;
}

async function main() {
  const llm = createLiveLlm();
  const out: Dialogue[] = [];
  for (const c of TALK_CASES) {
    const store = new MemoryStore();
    await store.createProfile({
      id: "u1", telegram_id: 1, tg_username: null, first_name: "Айгерим", display_name: "Айгерим",
      is_owner: false, invited_by: null, invite_code: null, locale: "ru",
    });
    store.profiles[0]!.tone = c.tone;
    store.nutrition.set("u1", { ...FULL });
    const turns: Dialogue["turns"] = [];
    for (const text of c.turns) {
      const fd = new FormData();
      fd.set("text", text);
      const res = await handleVoiceTurn(new Request("https://x/voice-turn", { method: "POST", body: fd }), {
        store, llm, stt: createMockStt(), model: LIVE_MODEL, authenticate: () => Promise.resolve("u1"), now: () => new Date(),
        writer: createMockWriter(), tg: mockTg(), background: () => {},
      });
      const ev = parseSse(await res.text());
      const err = ev.find((e) => e.type === "error");
      const answer = err ? `[ошибка ${String(err.data.code)}]` : ev.filter((e) => e.type === "say").map((e) => String(e.data.text)).join(" ");
      const msg = store.messages.filter((m) => m.role === "assistant").at(-1);
      turns.push({ text, answer, tools: (msg?.tools ?? []).map((t) => t.name).join(", ") });
      console.log(c.name, "|", text, "->", answer);
    }
    const replies = turns.map((t) => t.answer);
    out.push({
      name: c.name, tone: c.tone, turns, repeated: repeats(replies),
      facts: (await store.memoryFacts("u1")).map((f) => f.text),
      nameOk: c.nameCheckAt === undefined ? null : nameUsed(replies[c.nameCheckAt] ?? ""),
    });
  }
  const total = out.reduce((n, d) => n + d.turns.length, 0);
  const repeated = out.reduce((n, d) => n + d.repeated, 0);
  const share = total ? repeated / total : 0;
  const named = out.filter((d) => d.nameOk !== null);
  const md = [
    "# Живой разговор, живой прогон (умная Эфи, 05.12.2026)",
    "",
    `${new Date().toISOString().slice(0, 10)}. Claude Haiku 5.5 через настоящий обработчик \`voice-turn\` (текстовые ходы, хранилище в памяти). ` +
    "Диалоги — `supabase/functions/_eval/talk-cases.ts`.",
    "",
    `**Повторы начала:** ${repeated} из ${total} ответов (${Math.round(share * 100)}%), цель — не больше ${REPEAT_GOAL * 100}%: ` +
    (share <= REPEAT_GOAL ? "в норме." : "**выше нормы.**"),
    `**Имя сына в ответе:** ${named.map((d) => (d.nameOk ? "да" : "**нет**")).join(", ")}.`,
    "",
    ...out.flatMap((d) => [
      `## ${d.name} (${d.tone})`,
      "",
      `Повторов начала: ${d.repeated} из ${d.turns.length}. Запомненные факты: ${d.facts.length ? d.facts.map((f) => `«${f}»`).join(", ") : "—"}.`,
      "",
      "| Блогер | Эфи | Инструменты |",
      "|---|---|---|",
      ...d.turns.map((t) => `| ${t.text} | ${t.answer.replace(/\|/g, "/")} | ${t.tools || "—"} |`),
      "",
    ]),
  ].join("\n");
  await Deno.writeTextFile(new URL("../../../docs/stages/smarter-efi-talk.md", import.meta.url), md);
  console.log(md);
}

if (import.meta.main) {
  if (!Deno.args.includes("--yes")) {
    console.error("This run calls the Anthropic API and costs money (about $0.07). Run with --yes only on the owner's request.");
    Deno.exit(1);
  }
  await main();
}
