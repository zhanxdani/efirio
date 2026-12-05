import { assert, assertStringIncludes } from "jsr:@std/assert@1";
import { systemPrompt } from "./prompts.ts";

Deno.test("the prompt dictates no stock phrases (Efi says them in her own words)", () => {
  const p = systemPrompt("friendly");
  for (const s of ["Сейчас посчитаю.", "Записываю.", "Открываю.", "воду, чай или овощи"]) assert(!p.includes(s), s);
});

Deno.test("the prompt has the new parts: who she is, living speech, just talking, memory", () => {
  const p = systemPrompt("friendly");
  for (const s of ["Кто ты.", "Живая речь.", "Просто поговорить.", "Память."]) assertStringIncludes(p, s);
  assertStringIncludes(p, "своими словами");
  assertStringIncludes(p, "Отличный вопрос"); // the list of stock phrases to avoid
});

Deno.test("the safety rules of §10.3 stay, with breastfeeding and the hard-times rule", () => {
  const p = systemPrompt("sarcastic");
  assertStringIncludes(p, "1200 ккал для женщин");
  assertStringIncludes(p, "pause_coaching");
  assertStringIncludes(p, "кормление грудью");
  assertStringIncludes(p, "112");
});

Deno.test("memory is only on request; forget takes a kind and an id", () => {
  const p = systemPrompt("strict");
  assertStringIncludes(p, "remember");
  assertStringIncludes(p, "только когда блогер сам просит");
  assertStringIncludes(p, "forget");
});
