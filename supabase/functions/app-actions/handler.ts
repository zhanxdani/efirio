// POST {action, payload} -> JSON (SPEC §9.5): manual actions that need server logic. Stage 2: the ration ones
// (nutrition_save recomputes the norm, food_add, weight_add). The other actions of §9.5 arrive with their stages.
// Nothing here calls a paid service, so no limits and no usage are involved.
import { fail, json, preflight } from "../_shared/cors.ts";
import {
  addFood,
  loadView,
  logWeight,
  saveNutrition,
  today,
  validateFoodItem,
  validateNutritionPatch,
  validateWeight,
} from "../_shared/ration-service.ts";
import type { NutritionPatch, RationCtx } from "../_shared/ration-service.ts";
import type { Store } from "../_shared/store.ts";

export interface ActionDeps {
  store: Store;
  authenticate: (req: Request) => Promise<string | null>;
  now: () => Date;
}

/** §9.5 actions of later stages: known, but not available yet. */
const LATER = new Set(["onboarding_save", "script_request", "script_revise", "research_run", "telegram_send", "location_save", "account_delete"]);
const MAX_BODY = 8_000;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export async function handleAppActions(req: Request, deps: ActionDeps): Promise<Response> {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return fail("method_not_allowed", "POST only", 405);
  if (Number(req.headers.get("content-length") ?? "0") > MAX_BODY) return fail("too_long", "request is too large", 413);

  const userId = await deps.authenticate(req);
  if (!userId) return fail("unauthorized", "sign in first", 401);
  const profile = await deps.store.getProfileById(userId);
  if (!profile) return fail("no_profile", "profile not found", 403);
  if (profile.status === "blocked") return fail("blocked", "access is closed", 403);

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
  if (LATER.has(body.action)) return fail("not_available", `${body.action} arrives in a later stage`, 501);
  return fail("bad_action", "unknown action");
}
