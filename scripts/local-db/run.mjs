// Migrations + seed + pgTAP on a throwaway local PostgreSQL 17 (embedded-postgres, no Docker).
// Usage: pnpm test:db   (env: PG_PORT, KEEP=1 to leave the cluster dir for inspection)
// pgTAP itself is vendored in pgtap.sql (v1.3.3, built from the upstream source for PG >= 10).
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const port = Number(process.env.PG_PORT ?? 54391);
const dataDir = join(mkdtempSync(join(tmpdir(), "efirio-pg-")), "data");

const server = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: "postgres",
  password: "postgres",
  port,
  persistent: false,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
  onLog: () => {},
  onError: () => {},
});

const sqlFiles = (dir) =>
  readdirSync(join(root, dir)).filter((f) => f.endsWith(".sql")).sort().map((f) => [f, join(root, dir, f)]);

let failed = false;
let client;
try {
  await server.initialise();
  await server.start();
  client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await client.connect();
  await client.query(`alter database postgres set search_path = "$user", public, extensions`);
  await client.query(readFileSync(join(here, "bootstrap.sql"), "utf8"));
  await client.end();

  client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "postgres", database: "postgres" });
  await client.connect();
  await client.query("set search_path to extensions, public");
  await client.query(readFileSync(join(here, "pgtap.sql"), "utf8"));
  await client.query("reset search_path");

  for (const [name, path] of sqlFiles("supabase/migrations")) {
    process.stdout.write(`migrate: ${name}\n`);
    await client.query(readFileSync(path, "utf8"));
  }
  const seed = join(root, "supabase/seed.sql");
  await client.query(readFileSync(seed, "utf8"));

  let total = 0;
  for (const [name, path] of sqlFiles("supabase/tests")) {
    process.stdout.write(`== ${name}\n`);
    let results;
    try {
      results = await client.query(readFileSync(path, "utf8"));
    } catch (e) {
      failed = true;
      await client.query("rollback").catch(() => {});
      await client.query("reset role").catch(() => {});
      process.stdout.write(`ERROR: ${e.message}\n`);
      continue;
    }
    for (const r of Array.isArray(results) ? results : [results]) {
      if (!r.rows) continue;
      for (const row of r.rows) {
        const line = String(Object.values(row)[0] ?? "");
        if (!/^(ok|not ok|#|1\.\.)/.test(line)) continue;
        if (/^ok/.test(line)) total++;
        if (/^not ok|^# Looks like|^#\s+(Failed|Test Failed)/.test(line)) failed = true;
        if (!/^ok/.test(line) || process.env.VERBOSE) process.stdout.write(line + "\n");
      }
    }
  }
  process.stdout.write(failed ? "PGTAP FAILURES\n" : `ALL PGTAP TESTS PASSED (${total} assertions)\n`);
} catch (e) {
  failed = true;
  process.stdout.write(`FATAL: ${e.stack ?? e}\n`);
} finally {
  await client?.end().catch(() => {});
  await server.stop().catch(() => {});
  if (!process.env.KEEP) rmSync(dirname(dataDir), { recursive: true, force: true });
}
process.exitCode = failed ? 1 : 0;
