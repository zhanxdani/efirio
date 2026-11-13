// deno test --allow-env supabase/functions/_shared/
import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import {
  codeChoices,
  derivePassword,
  describeUserAgent,
  emailFor,
  isInviteCode,
  parseOwnerIds,
  randomId,
  randomMatchCode,
  sha256Hex,
  timingSafeEqual,
} from "./auth.ts";

Deno.test("password is deterministic per user and depends on the pepper and the id", async () => {
  assertEquals(await derivePassword("p", 42), await derivePassword("p", 42));
  assertNotEquals(await derivePassword("p", 42), await derivePassword("p", 43));
  assertNotEquals(await derivePassword("p", 42), await derivePassword("q", 42));
});

Deno.test("password matches an independent HMAC-SHA256 computation", async () => {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode("pepper"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("1001")));
  const hex = Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
  assertEquals(await derivePassword("pepper", 1001), hex);
});

Deno.test("service email uses the .invalid domain", () => {
  assertEquals(emailFor(77), "tg_77@users.invalid");
});

Deno.test("sha256Hex of a known value", async () => {
  assertEquals(await sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

Deno.test("owner ids are parsed leniently", () => {
  assertEquals([...parseOwnerIds(" 12, x, -3, 0, 99 ,")], [12, 99]);
  assertEquals(parseOwnerIds(undefined).size, 0);
});

Deno.test("timingSafeEqual", () => {
  assert(timingSafeEqual("abc", "abc"));
  assert(!timingSafeEqual("abc", "abd"));
  assert(!timingSafeEqual("abc", "ab"));
});

Deno.test("public ids fit a Telegram start parameter", () => {
  for (let i = 0; i < 50; i++) {
    const id = randomId(16);
    assertEquals(id.length, 16);
    assert(/^[a-z0-9]+$/.test(id));
    assert(`login_${id}`.length <= 64);
  }
});

Deno.test("match codes have two digits", () => {
  for (let i = 0; i < 200; i++) assert(/^\d\d$/.test(randomMatchCode()));
});

Deno.test("codeChoices: three different codes including the right one", () => {
  for (let i = 0; i < 100; i++) {
    const right = randomMatchCode();
    const c = codeChoices(right);
    assertEquals(c.length, 3);
    assertEquals(new Set(c).size, 3);
    assert(c.includes(right));
  }
});

Deno.test("describeUserAgent names browser and system", () => {
  assertEquals(
    describeUserAgent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"),
    "Safari, macOS",
  );
  assertEquals(
    describeUserAgent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36"),
    "Chrome, Android",
  );
  assertEquals(describeUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit Safari/604.1"), "Safari, iOS");
  assertEquals(describeUserAgent(null), "неизвестное устройство");
});

Deno.test("invite code format: 8 chars from A-Z and 2-9", () => {
  assert(isInviteCode("ABCDEFGH"));
  assert(isInviteCode("AB23CD45"));
  assert(!isInviteCode("abcdefgh"));
  assert(!isInviteCode("ABCDEFG1")); // 1 is not allowed
  assert(!isInviteCode("ABCDEFGHJ"));
});
