import { describe, expect, it } from "vitest";
import type { RationView, ScriptCard, StoryCard, TodayView } from "../../types/db";
import { buildTasks, currentTask, isIdeaToday, mealWindow, type PocketData, type TaskCard } from "./pickTask";

const DAY = "2026-12-05";
const at = (hhmm: string, tz = "UTC") => {
  // a moment whose local time in `tz` is DAY hh:mm (only UTC and Asia/Almaty, +05:00, are used here)
  const offset = tz === "Asia/Almaty" ? "+05:00" : "Z";
  return new Date(`${DAY}T${hhmm}:00${offset}`);
};

const script = (status: ScriptCard["status"], id = 5): ScriptCard => ({ id, title: "Мой завтрак за 5 минут", status, duration_sec: 30, topic_id: 1 });
const story = (n: number, status: StoryCard["status"]): StoryCard => ({ id: 10 + n, n, show: "кадр", text: "слова", status });

function todayView(o: { scripts?: ScriptCard[]; stories?: StoryCard[]; day?: string } = {}): TodayView {
  const scripts = o.scripts ?? [];
  return {
    day: o.day ?? DAY,
    topics: scripts.map((s, i) => ({ id: i + 1, title: `Тема ${i + 1}`, why: "", color: "a" as const, source: "niche" as const, script: s })),
    extra: [],
    writing: 0,
    shot: scripts.filter((s) => s.status === "shot").length,
    total: scripts.length,
    stories: o.stories ?? [],
    topicsAt: null,
  };
}

const ration = (coaching = true, complete = true): RationView => ({
  day: DAY, coaching, complete, daily_kcal: 1800, eaten: 0, remaining: 1800, entries: [], goal: null,
  weight: { last: null, last_day: null, series: [] },
});

function data(o: Partial<PocketData> = {}): PocketData {
  return {
    today: todayView(),
    ideasCount: 4,
    ideaToday: true,
    locationsCount: 1,
    ration: ration(),
    mealTimes: [],
    timezone: "UTC",
    now: at("11:00"),
    ...o,
  };
}

const kinds = (l: TaskCard[] | null) => l?.map((t) => t.kind);

describe("buildTasks", () => {
  it("a ready script of the day comes first, with its title and length", () => {
    const l = buildTasks(data({ today: todayView({ scripts: [script("ready")] }), ideaToday: false }));
    expect(l?.[0]).toMatchObject({ kind: "reel", scriptId: 5, params: { title: "Мой завтрак за 5 минут", seconds: 30 } });
    expect(kinds(l)).toEqual(["reel", "idea"]);
  });

  it("a sent script counts too; when every script is shot there is no reel", () => {
    expect(kinds(buildTasks(data({ today: todayView({ scripts: [script("sent")] }) })))).toEqual(["reel"]);
    expect(kinds(buildTasks(data({ today: todayView({ scripts: [script("shot", 5), script("shot", 6)] }) })))).toEqual([]);
  });

  it("stories: two of three left → stories with left 2; none shot → «Сними три сторис»; all shot → none", () => {
    const some = buildTasks(data({ today: todayView({ stories: [story(1, "shot"), story(2, "ready"), story(3, "ready")] }) }));
    expect(some?.[0]).toMatchObject({ kind: "stories", params: { left: 2 } });
    expect(some?.[0]?.title).toBe("pocket.stories.title");
    const none = buildTasks(data({ today: todayView({ stories: [story(1, "ready"), story(2, "ready"), story(3, "ready")] }) }));
    expect(none?.[0]?.title).toBe("pocket.stories.titleAll");
    expect(none?.[0]?.params.left).toBe(3);
    expect(kinds(buildTasks(data({ today: todayView({ stories: [story(1, "shot"), story(2, "shot"), story(3, "shot")] }) })))).toEqual([]);
  });

  it("idea: offered until there is a new idea today, with the box size; an empty box has its own line", () => {
    const l = buildTasks(data({ ideaToday: false, ideasCount: 4 }));
    expect(l?.[0]).toMatchObject({ kind: "idea", params: { count: 4 }, why: "pocket.idea.why" });
    expect(kinds(buildTasks(data({ ideaToday: true })))).toEqual([]);
    expect(buildTasks(data({ ideaToday: false, ideasCount: 0 }))?.[0]?.why).toBe("pocket.idea.whyEmpty");
  });

  it("place: only when no place is saved", () => {
    expect(kinds(buildTasks(data({ locationsCount: 0 })))).toEqual(["place"]);
    expect(kinds(buildTasks(data({ locationsCount: 1 })))).toEqual([]);
  });

  it("food: lunch window without an entry since 12:00 → food lunch; an entry at 12:30 → none", () => {
    const l = buildTasks(data({ now: at("13:00"), mealTimes: ["2026-12-05T08:10:00Z"] }));
    expect(l?.[0]).toMatchObject({ kind: "food", meal: "lunch", title: "pocket.food.title.lunch" });
    expect(kinds(buildTasks(data({ now: at("13:00"), mealTimes: ["2026-12-05T12:30:00Z"] })))).toEqual([]);
  });

  it("food: never when coaching is off (a §10.3 risk) or the profile is incomplete, never outside a window", () => {
    expect(kinds(buildTasks(data({ now: at("13:00"), ration: ration(false, true) })))).toEqual([]);
    expect(kinds(buildTasks(data({ now: at("13:00"), ration: ration(true, false) })))).toEqual([]);
    expect(kinds(buildTasks(data({ now: at("11:00") })))).toEqual([]);
    expect(kinds(buildTasks(data({ now: at("13:00"), ration: null })))).toEqual([]);
  });

  it("food: yesterday's entries do not count for today's window", () => {
    expect(kinds(buildTasks(data({ now: at("07:30"), mealTimes: ["2026-12-04T08:00:00Z"] })))).toEqual(["food"]);
  });

  it("the profile's time zone wins over the phone's: 07:30 in Almaty is breakfast", () => {
    const now = at("07:30", "Asia/Almaty"); // 02:30 UTC
    expect(mealWindow(now, "Asia/Almaty")).toBe("breakfast");
    expect(mealWindow(now, "UTC")).toBeNull();
    expect(buildTasks(data({ now, timezone: "Asia/Almaty" }))?.[0]).toMatchObject({ kind: "food", meal: "breakfast" });
  });

  it("the full order is reel, stories, idea, place, food", () => {
    const l = buildTasks(data({
      today: todayView({ scripts: [script("ready")], stories: [story(1, "ready")] }),
      ideaToday: false, locationsCount: 0, now: at("19:00"),
    }));
    expect(kinds(l)).toEqual(["reel", "stories", "idea", "place", "food"]);
    expect(l?.[4]?.meal).toBe("dinner");
  });

  it("nothing fits → []; anything not loaded yet → null", () => {
    expect(buildTasks(data())).toEqual([]);
    expect(buildTasks(data({ today: null }))).toBeNull();
    expect(buildTasks(data({ ideasCount: null }))).toBeNull();
    expect(buildTasks(data({ ideaToday: null }))).toBeNull();
    expect(buildTasks(data({ locationsCount: null }))).toBeNull();
  });

  it("a today view of another day (midnight with the app open) is not today's yet → null", () => {
    expect(buildTasks(data({ today: todayView({ day: "2026-12-04", scripts: [script("ready")] }) }))).toBeNull();
  });
});

describe("mealWindow", () => {
  it("07–10, 12–15, 18–21, the end not included", () => {
    expect(mealWindow(at("07:00"), "UTC")).toBe("breakfast");
    expect(mealWindow(at("09:59"), "UTC")).toBe("breakfast");
    expect(mealWindow(at("10:00"), "UTC")).toBeNull();
    expect(mealWindow(at("12:00"), "UTC")).toBe("lunch");
    expect(mealWindow(at("15:00"), "UTC")).toBeNull();
    expect(mealWindow(at("20:59"), "UTC")).toBe("dinner");
    expect(mealWindow(at("21:00"), "UTC")).toBeNull();
  });
});

describe("isIdeaToday", () => {
  it("counts by the profile's day: an idea at 23:50 is yesterday's at 00:10", () => {
    expect(isIdeaToday(["2026-12-04T23:50:00Z"], new Date("2026-12-05T00:10:00Z"), "UTC")).toBe(false);
    expect(isIdeaToday(["2026-12-05T00:05:00Z"], new Date("2026-12-05T00:10:00Z"), "UTC")).toBe(true);
    // 20:00 UTC on the 4th is already the 5th in Almaty
    expect(isIdeaToday(["2026-12-04T20:00:00Z"], at("09:00", "Asia/Almaty"), "Asia/Almaty")).toBe(true);
    expect(isIdeaToday([], new Date(), "UTC")).toBe(false);
  });
});

describe("currentTask", () => {
  const card = (kind: TaskCard["kind"]): TaskCard => ({ kind, title: "", why: "", params: {} });
  const list = [card("reel"), card("idea"), card("place")];
  it("skipped tasks go to the end, in the order they were skipped", () => {
    expect(currentTask(list, ["reel"])?.kind).toBe("idea");
    expect(currentTask(list, ["reel", "idea"])?.kind).toBe("place");
    expect(currentTask(list, ["reel", "idea", "place"])?.kind).toBe("reel");
    expect(currentTask(list, ["idea", "reel", "place"])?.kind).toBe("idea");
    expect(currentTask([], ["reel"])).toBeNull();
  });
});
