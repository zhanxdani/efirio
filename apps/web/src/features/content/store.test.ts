import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
interface Call { table: string; op: string; args: unknown[] }

const tables: Record<string, Row[]> = {};
const calls: Call[] = [];
let rpcFails = false;
const rpc = vi.fn(async (_name: string) => {
  if (rpcFails) throw new Error("offline");
  return { data: null, error: null };
});

/** A chainable stand-in for a supabase query: records every call and honours eq/neq/in/order. */
function query(table: string) {
  let rows = [...(tables[table] ?? [])];
  const q = {
    select: (...a: unknown[]) => { calls.push({ table, op: "select", args: a }); return q; },
    delete: () => { calls.push({ table, op: "delete", args: [] }); return q; },
    update: (v: Row) => { calls.push({ table, op: "update", args: [v] }); return q; },
    eq: (col: string, v: unknown) => { calls.push({ table, op: "eq", args: [col, v] }); rows = rows.filter((r) => r[col] === undefined || r[col] === v); return q; },
    neq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] !== v); return q; },
    is: (col: string, v: unknown) => { calls.push({ table, op: "is", args: [col, v] }); rows = rows.filter((r) => (r[col] ?? null) === v); return q; },
    in: (col: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[col])); return q; },
    order: (col: string, o?: { ascending?: boolean }) => {
      const dir = o?.ascending === false ? -1 : 1;
      rows = [...rows].sort((a, b) => (String(a[col]) < String(b[col]) ? -dir : String(a[col]) > String(b[col]) ? dir : 0));
      return q;
    },
    limit: () => q,
    then: (ok: (v: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: rows, error: null }).then(ok),
  };
  return q;
}

vi.mock("../../shared/lib/supabase", () => ({
  supabase: () => ({
    from: (t: string) => query(t),
    rpc,
    auth: { getSession: async () => ({ data: { session: { access_token: "t" } } }) },
  }),
}));

const { deleteIdea, fetchIdeas, fetchToday, markStoryShot, touchSeen, useContent } = await import("./store");
const { fetchMealTimes } = await import("../ration/store");

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  calls.length = 0;
  rpcFails = false;
  useContent.getState().reset();
});

describe("fetchToday", () => {
  it("returns the day's stories in n order and when the first topic appeared", async () => {
    tables.topics = [
      { id: 1, title: "Т1", why: "", color: "a", source: "niche", day: today, created_at: "2026-12-05T01:10:00Z" },
      { id: 2, title: "Т2", why: "", color: "b", source: "niche", day: today, created_at: "2026-12-05T01:00:00Z" },
    ];
    tables.scripts = [];
    tables.jobs = [];
    tables.stories = [
      { id: 13, n: 3, show: "чай", text: "три", status: "ready" },
      { id: 11, n: 1, show: "окно", text: "раз", status: "shot" },
      { id: 12, n: 2, show: "стол", text: "два", status: "ready" },
    ];
    const v = await fetchToday("u1", "UTC");
    expect(v.stories.map((s) => s.n)).toEqual([1, 2, 3]);
    expect(v.stories[0]).toEqual({ id: 11, n: 1, show: "окно", text: "раз", status: "shot" });
    expect(v.topicsAt).toBe("2026-12-05T01:00:00Z");
  });

  it("gives no stories and no topicsAt on an empty day", async () => {
    tables.topics = []; tables.scripts = []; tables.jobs = []; tables.stories = [];
    const v = await fetchToday("u1", "UTC");
    expect(v.stories).toEqual([]);
    expect(v.topicsAt).toBeNull();
  });
});

describe("ideas", () => {
  it("fetchIdeas lists the newest first", async () => {
    tables.ideas = [
      { id: 1, text: "старая", used_topic_id: null, created_at: "2026-12-01T10:00:00Z" },
      { id: 2, text: "новая", used_topic_id: 7, created_at: "2026-12-04T10:00:00Z" },
    ];
    expect((await fetchIdeas("u1")).map((i) => i.id)).toEqual([2, 1]);
  });

  it("deleteIdea deletes under RLS and re-reads the list", async () => {
    useContent.setState({ owner: { userId: "u1", timezone: "UTC" } });
    tables.ideas = [{ id: 1, text: "первая", used_topic_id: null, created_at: "2026-12-01T10:00:00Z" }];
    await deleteIdea(2);
    const del = calls.findIndex((c) => c.table === "ideas" && c.op === "delete");
    expect(del).toBeGreaterThanOrEqual(0);
    expect(calls[del + 1]).toEqual({ table: "ideas", op: "eq", args: ["id", 2] });
    expect(useContent.getState().ideas?.map((i) => i.id)).toEqual([1]);
  });
});

describe("markStoryShot", () => {
  it("sends update({status:'shot'}) for that story", async () => {
    tables.topics = []; tables.scripts = []; tables.jobs = []; tables.stories = [];
    await markStoryShot(12);
    const up = calls.findIndex((c) => c.table === "stories" && c.op === "update");
    expect(calls[up]?.args).toEqual([{ status: "shot" }]);
    expect(calls[up + 1]).toEqual({ table: "stories", op: "eq", args: ["id", 12] });
  });
});

describe("touchSeen", () => {
  it("calls touch_seen and swallows errors", async () => {
    await touchSeen();
    expect(rpc).toHaveBeenCalledWith("touch_seen");
    rpcFails = true;
    await expect(touchSeen()).resolves.toBeUndefined();
  });
});

describe("fetchMealTimes", () => {
  it("returns created_at of the day's entries that are not deleted", async () => {
    tables.food_log = [
      { id: 1, day: today, created_at: "2026-12-05T08:00:00Z", deleted_at: null },
      { id: 2, day: today, created_at: "2026-12-05T09:00:00Z", deleted_at: "2026-12-05T09:05:00Z" },
      { id: 3, day: today, created_at: "2026-12-05T13:00:00Z", deleted_at: null },
    ];
    expect(await fetchMealTimes("u1", today)).toEqual(["2026-12-05T08:00:00Z", "2026-12-05T13:00:00Z"]);
  });
});
