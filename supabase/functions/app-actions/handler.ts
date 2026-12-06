// POST {action, payload} -> JSON (SPEC §9.5): manual actions that need server logic.
// Stage 2: the ration ones (nutrition_save recomputes the norm, food_add, weight_add).
// Stage 3: script_request, script_revise, topics_request (background jobs: limits and usage live in startJob),
// telegram_send, location_save (multipart: the frame). Stage 4: research_run (the first run or a manual one).
// Stage 5: account_delete ({confirm: true}; the settings button, F-52, N-8). onboarding_save comes later.
// Pocket Efi (§9, §10): place_check and food_photo (multipart: one rear-camera frame to Haiku; nothing stored);
// voices and voice_preview (settings: the picked voices and a short line in one, queued for the tts function).
import { deleteAccount } from "../_shared/account.ts";
import { fail, json, preflight } from "../_shared/cors.ts";
import type { ScriptWriter } from "../_shared/content.ts";
import {
  ensureTopics,
  locationCards,
  saveLocation,
  scriptsView,
  sendScripts,
  startJob,
  todayView,
  validateBrief,
  validateInstruction,
  validateLocationName,
} from "../_shared/content-service.ts";
import type { ContentCtx, StartResult } from "../_shared/content-service.ts";
import type { Tg } from "../_shared/telegram.ts";
import { isJpeg } from "../_shared/wav.ts";
import {
  addFood,
  loadView,
  logWeight,
  saveNutrition,
  today,
  validateFoodItem,
  validateNutritionPatch,
  validateWeight,
  withoutAdvice,
} from "../_shared/ration-service.ts";
import type { NutritionPatch, RationCtx } from "../_shared/ration-service.ts";
import { researchView, startRun } from "../_shared/research-service.ts";
import type { AuthService, Store } from "../_shared/store.ts";
import type { ResearchServices } from "../voice-turn/handler.ts";
import type { WriterResult } from "../_shared/content.ts";
import { FRAME_CHECKS_PER_HOUR, FrameCheckError } from "../_shared/frame-check.ts";
import type { FrameCheck, FrameChecker } from "../_shared/frame-check.ts";
import { FOOD_PHOTOS_PER_HOUR, FoodPhotoError, toFoodItems } from "../_shared/food-photo.ts";
import type { FoodGuess, FoodPhotoChecker } from "../_shared/food-photo.ts";
import { checkLimits } from "../_shared/limits.ts";
import { PLACE_CHECKS_PER_HOUR, PlaceCheckError } from "../_shared/place-check.ts";
import type { PlaceCheck, PlaceChecker } from "../_shared/place-check.ts";
import { crisisActive } from "../_shared/safety.ts";
import { previewLine, VOICE_PREVIEWS_PER_HOUR, voiceOptions } from "../_shared/voices.ts";
import type { Profile } from "../_shared/types.ts";
import { recordLlmUsage } from "../_shared/usage.ts";

export interface ActionDeps {
  store: Store;
  authenticate: (req: Request) => Promise<string | null>;
  now: () => Date;
  writer: ScriptWriter;
  tg: Tg;
  background: (p: Promise<unknown>) => void;
  /** Competitor research (stage 4); without it research_run answers not_available. */
  research?: ResearchServices;
  /** Auth users (stage 5): account_delete; without it the action answers not_available. */
  auth?: AuthService;
  /** «Проверь кадр» (laptop studio): frame_check; without it the action answers not_available. */
  frameChecker?: FrameChecker;
  /** The place with the rear camera (pocket Efi §9): place_check; without it not_available. */
  placeChecker?: PlaceChecker;
  /** Food by photo (pocket Efi §10): food_photo; without it not_available. */
  foodPhoto?: FoodPhotoChecker;
}

/** §9.5 actions of later stages: known, but not available yet. */
const LATER = new Set(["onboarding_save"]);
const MAX_BODY = 8_000;
/** location_save, frame_check, place_check and food_photo carry a JPEG frame (≤ 150 KB, F-24) in multipart. */
const MAX_MULTIPART = 200_000;
const MAX_FRAME = 150_000;

function startFail(r: Extract<StartResult, { ok: false }>): Response {
  if (r.code === "limit_scripts") return fail("limit_scripts", "daily script jobs are used up", 429);
  return fail(r.code, "paid calls are stopped", 429);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function handleAppActions(req: Request, deps: ActionDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  const multipart = (req.headers.get("content-type") ?? "").includes("multipart/form-data");
  if (Number(req.headers.get("content-length") ?? "0") > (multipart ? MAX_MULTIPART : MAX_BODY)) {
    return fail("too_long", "request is too large", 413);
  }

  const userId = await deps.authenticate(req);
  if (!userId) return fail("unauthorized", "sign in first", 401);
  const profile = await deps.store.getProfileById(userId);
  if (!profile) return fail("no_profile", "profile not found", 403);
  if (profile.status === "blocked") return fail("blocked", "access is closed", 403);

  const content: ContentCtx = {
    store: deps.store, userId, profile, now: deps.now(), writer: deps.writer, tg: deps.tg, background: deps.background,
  };

  if (multipart) {
    // Multipart actions carry the current frame: save it as a place (F-40) or check it before a take (studio).
    const form = await req.formData().catch(() => null);
    const action = form?.get("action");
    if (!form || !["location_save", "frame_check", "place_check", "food_photo"].includes(String(action))) {
      return fail("bad_request", "multipart is only for location_save, frame_check, place_check and food_photo");
    }
    const file = form.get("frame");
    const frame = file && typeof file !== "string" ? new Uint8Array(await file.arrayBuffer()) : null;
    if (action === "frame_check") return await frameCheck(deps, profile, frame);
    if (action === "place_check") return await placeCheck(deps, profile, frame);
    if (action === "food_photo") return await foodPhotoAction(deps, profile, frame);
    const name = validateLocationName(form.get("name"));
    if (!name) return fail("invalid", "name must be 1..60 characters");
    if (!frame || frame.length > MAX_FRAME || !isJpeg(frame)) return fail("invalid", "frame must be a JPEG up to 150 KB");
    const r = await saveLocation(content, name, frame);
    if (!r.ok) return fail(r.code, "cannot save the place", r.code === "too_many" ? 409 : 400);
    return json({ location: r.location, locations: await locationCards(content) });
  }

  const body = await req.json().catch(() => null) as unknown;
  if (!isObj(body) || typeof body.action !== "string") return fail("bad_request", "expected {action, payload}");
  const payload = body.payload ?? {};
  if (!isObj(payload)) return fail("bad_request", "payload must be an object");
  const ctx: RationCtx = { store: deps.store, userId, timezone: profile.timezone, tone: profile.tone, now: deps.now() };

  switch (body.action) {
    case "nutrition_save": {
      // Coaching comes back only from here, the settings (§10.3); the model can only switch it off.
      let coaching: boolean | undefined;
      if ("coaching" in payload) {
        if (typeof payload.coaching !== "boolean") return fail("invalid", "coaching must be a boolean");
        coaching = payload.coaching;
      }
      let patch: NutritionPatch = {};
      if (Object.keys(payload).some((k) => k !== "coaching")) {
        const v = validateNutritionPatch(payload, today(ctx), ["coaching"]);
        if (!v.ok) return fail("invalid", v.error);
        patch = v.value;
      } else if (coaching === undefined) return fail("invalid", "nothing to save");
      const saved = await saveNutrition(ctx, patch, coaching);
      const norm = saved.norm.ok
        ? { daily_kcal: saved.norm.daily_kcal, unrealistic: saved.norm.unrealistic, realistic_date: saved.norm.realistic_date, needs_date: saved.norm.needs_date }
        : null;
      return json({ ration: await loadView(ctx), norm: saved.row.coaching ? norm : null, minor: saved.minor });
    }

    case "food_add": {
      const { replace_id, ...item } = payload;
      const v = validateFoodItem(item);
      if (!v.ok) return fail("invalid", v.error);
      if (replace_id !== undefined) {
        // «поправить запись» (F-28): the old entry is marked deleted and the corrected one is added.
        if (typeof replace_id !== "number" || !Number.isInteger(replace_id)) return fail("invalid", "replace_id must be an integer");
        if (!(await deps.store.deleteFood(userId, replace_id))) return fail("not_found", "no such entry", 404);
      }
      await addFood(ctx, [v.value], "manual");
      return json({ ration: await loadView(ctx) });
    }

    case "weight_add": {
      if (Object.keys(payload).some((k) => k !== "kg")) return fail("invalid", "only kg is allowed");
      const v = validateWeight(payload.kg);
      if (!v.ok) return fail("invalid", v.error);
      await logWeight(ctx, v.value);
      return json({ ration: await loadView(ctx) });
    }
  }
  switch (body.action) {
    case "script_request": {
      if (Object.keys(payload).some((k) => k !== "brief")) return fail("invalid", "only brief is allowed");
      const brief = validateBrief(payload.brief);
      if (!brief) return fail("invalid", "brief must be 3..300 characters");
      const r = await startJob(content, "script", { brief });
      if (!r.ok) return startFail(r);
      return json({ job: { id: r.job.id, kind: r.job.kind, state: r.job.state }, scripts: await scriptsView(content) });
    }

    case "script_revise": {
      if (Object.keys(payload).some((k) => k !== "id" && k !== "instruction")) return fail("invalid", "only id and instruction are allowed");
      if (typeof payload.id !== "number" || !Number.isInteger(payload.id)) return fail("invalid", "id must be an integer");
      const instruction = validateInstruction(payload.instruction);
      if (!instruction) return fail("invalid", "instruction must be 3..300 characters");
      if (!(await deps.store.getScript(userId, payload.id))) return fail("not_found", "no such script", 404);
      const r = await startJob(content, "revise", { script_id: payload.id, instruction });
      if (!r.ok) return startFail(r);
      return json({ job: { id: r.job.id, kind: r.job.kind, state: r.job.state }, scripts: await scriptsView(content) });
    }

    case "topics_request": {
      // TODO(spec): not in §9.5 — the «Подготовить темы» button of an empty `today` scene.
      if (Object.keys(payload).length) return fail("invalid", "no fields expected");
      const r = await ensureTopics(content);
      if (r && !r.ok) return startFail(r);
      return json({ job: r ? { id: r.job.id, kind: r.job.kind, state: r.job.state } : null, today: await todayView(content) });
    }

    case "telegram_send": {
      if (Object.keys(payload).some((k) => k !== "kind" && k !== "ids") || payload.kind !== "scripts") return fail("invalid", "kind must be scripts");
      const ids = payload.ids ?? [];
      if (!Array.isArray(ids) || !ids.every((x) => typeof x === "number" && Number.isInteger(x))) return fail("invalid", "ids must be integers");
      const r = await sendScripts(content, ids as number[]);
      if (!r.ok) return fail(r.code, "nothing was sent", r.code === "telegram_failed" ? 502 : 409);
      return json({ sent: r.sent });
    }

    case "voices": {
      if (Object.keys(payload).length) return fail("invalid", "no fields expected");
      return json({ voices: voiceOptions(await deps.store.getSettings()) });
    }

    case "voice_preview": {
      // Only queued: the tts function speaks it and records the spend, as for answers.
      const key = payload.voice_key;
      if (Object.keys(payload).length !== 1 || typeof key !== "string") return fail("invalid", "payload must be {voice_key}");
      if (!voiceOptions(await deps.store.getSettings()).some((v) => v.key === key)) return fail("invalid", "unknown voice");
      const limit = await checkLimits(deps.store, profile, "voice", deps.now());
      if (!limit.ok) return fail(limit.code, "voice is stopped", 429);
      if (!(await deps.store.rateLimitHit(`voice_preview:${userId}`, VOICE_PREVIEWS_PER_HOUR, 3600))) {
        return fail("rate_limited", "too many previews this hour", 429);
      }
      const id = await deps.store.enqueueTts({ user_id: userId, text: previewLine(profile.assistant_name), voice_key: key });
      return json({ tts_id: id });
    }

    case "account_delete": {
      // The app asks first; the explicit flag keeps a stray call from deleting everything.
      if (payload.confirm !== true || Object.keys(payload).length !== 1) return fail("invalid", "payload must be {confirm: true}");
      if (!deps.auth) return fail("not_available", "account deletion is not configured", 501);
      await deleteAccount(deps.store, deps.auth, profile);
      return json({ deleted: true });
    }

    case "research_run": {
      if (Object.keys(payload).length) return fail("invalid", "no fields expected");
      if (!deps.research) return fail("not_available", "research is not configured", 501);
      const rdeps = { ...deps.research, store: deps.store, writer: deps.writer, tg: deps.tg, now: deps.now, background: deps.background };
      const first = !(await deps.store.latestRun(userId));
      const r = await startRun(rdeps, userId, first ? "first" : "manual");
      if (!r.ok) {
        if (r.code === "no_competitors") return fail("no_competitors", "add a competitor first", 409);
        if (r.code === "running") return fail("running", "a run is already going", 409);
        if (r.code === "daily_limit") return fail("daily_limit", "one run a day; the nightly run comes by itself", 429);
        return fail(r.code, "paid calls are stopped", 429);
      }
      return json({
        run: { id: r.run.id, kind: r.run.kind, state: r.run.state },
        research: await researchView(deps.store, userId, profile.timezone, deps.now()),
      });
    }
  }
  if (LATER.has(body.action)) return fail("not_available", `${body.action} arrives in a later stage`, 501);
  return fail("bad_action", "unknown action");
}

/** «Проверь кадр»: one frame to Haiku; paid (pause and cap), 12 an hour; the frame is neither stored nor logged. */
async function frameCheck(deps: ActionDeps, profile: Profile, frame: Uint8Array | null): Promise<Response> {
  if (!deps.frameChecker) return fail("not_available", "frame check is not available", 501);
  const stop = await photoGate(deps, profile, frame, "frame_check", FRAME_CHECKS_PER_HOUR);
  if (stop) return stop;
  let r: WriterResult<FrameCheck>;
  try {
    r = await deps.frameChecker.check(frame!, profile.tone);
  } catch (e) {
    if (!(e instanceof FrameCheckError)) throw e;
    console.error("frame_check", e.message);
    return fail("check_failed", "the frame could not be checked", 502);
  }
  const settings = await deps.store.getSettings();
  await recordLlmUsage(deps.store, profile.id, "llm_live", r.model, r.usage, settings.prices);
  return json({ check: r.value });
}

/** The common gate of a camera look (frame_check, place_check, food_photo): a JPEG frame, paid (pause and cap), a per-hour limit. */
async function photoGate(deps: ActionDeps, profile: Profile, frame: Uint8Array | null, key: string, perHour: number): Promise<Response | null> {
  if (!frame || frame.length > MAX_FRAME || !isJpeg(frame)) return fail("invalid", "frame must be a JPEG up to 150 KB");
  const limit = await checkLimits(deps.store, profile, "paid", deps.now());
  if (!limit.ok) return fail(limit.code, "paid calls are stopped", 429);
  if (!(await deps.store.rateLimitHit(`${key}:${profile.id}`, perHour, 3600))) return fail("rate_limited", "too many looks this hour", 429);
  return null;
}

/** The place with the rear camera (pocket Efi §9): light and background marks and a name; nothing stored. */
async function placeCheck(deps: ActionDeps, profile: Profile, frame: Uint8Array | null): Promise<Response> {
  if (!deps.placeChecker) return fail("not_available", "place check is not available", 501);
  const stop = await photoGate(deps, profile, frame, "place_check", PLACE_CHECKS_PER_HOUR);
  if (stop) return stop;
  let r: WriterResult<PlaceCheck>;
  try {
    r = await deps.placeChecker.check(frame!, profile.tone);
  } catch (e) {
    if (!(e instanceof PlaceCheckError)) throw e;
    console.error("place_check", e.message);
    return fail("check_failed", "the place could not be checked", 502);
  }
  const settings = await deps.store.getSettings();
  await recordLlmUsage(deps.store, profile.id, "llm_live", r.model, r.usage, settings.prices);
  return json({ check: r.value });
}

/**
 * Food by photo (pocket Efi §10): the dishes are logged as camera entries by the server (the client computes no
 * calories); the answer carries them, the ration view and `soft` (hard words lately: the view comes without the norm,
 * what is left and the goal).
 */
async function foodPhotoAction(deps: ActionDeps, profile: Profile, frame: Uint8Array | null): Promise<Response> {
  if (!deps.foodPhoto) return fail("not_available", "food photo is not available", 501);
  const stop = await photoGate(deps, profile, frame, "food_photo", FOOD_PHOTOS_PER_HOUR);
  if (stop) return stop;
  let r: WriterResult<FoodGuess>;
  try {
    r = await deps.foodPhoto.guess(frame!);
  } catch (e) {
    if (!(e instanceof FoodPhotoError)) throw e;
    console.error("food_photo", e.message);
    return fail("check_failed", "the photo could not be read", 502);
  }
  const settings = await deps.store.getSettings();
  await recordLlmUsage(deps.store, profile.id, "llm_live", r.model, r.usage, settings.prices);
  if (r.value.items.length === 0) return fail("not_food", "no food in the photo", 422);
  const now = deps.now();
  const ration: RationCtx = { store: deps.store, userId: profile.id, timezone: profile.timezone, tone: profile.tone, now };
  const rows = await addFood(ration, toFoodItems(r.value), "camera");
  const [view, recent] = await Promise.all([loadView(ration), deps.store.recentMessages(profile.id, 20)]);
  // §10.3, F-28: in the gentle mode the answer has no norm and nothing «left» — decided here, not in the app.
  const soft = crisisActive(recent, "", now);
  return json({
    items: rows.map((f) => ({ id: f.id, name: f.name, qty: f.qty, unit: f.unit, kcal: f.kcal })),
    ration: soft ? withoutAdvice(view) : view,
    soft,
  });
}
