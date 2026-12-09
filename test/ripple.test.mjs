import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = new URL("../dist/ripple.mjs", import.meta.url).pathname;
const run = (...a) => execFileSync("node", [cli, ...a], { encoding: "utf8" });
const git = (cwd, ...a) => execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "ripple-"));
  git(dir, "init", "-q");
  mkdirSync(join(dir, "lib")); mkdirSync(join(dir, "test"));
  const commit = (files, msg) => { for (const f of files) writeFileSync(join(dir, f), Math.random().toString()); git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", msg); };
  commit(["lib/a.js", "lib/b.js", "test/a.test.js", "lib/c.js"], "feat: start");
  for (let i = 0; i < 4; i++) commit(["lib/a.js", "test/a.test.js"], `change a ${i}`);
  commit(["lib/a.js"], "fix: a broke (#9)");
  commit(["lib/b.js", "lib/c.js"], "change b and c");
  return dir;
}

test("ingest is idempotent and brief ranks the file that changes with the seed", () => {
  const repo = fixture(); const db = join(mkdtempSync(join(tmpdir(), "ripple-db-")), "t.rl");
  const first = JSON.parse(run("ingest", repo, "--db", db, "--name", "t/t"));
  const second = JSON.parse(run("ingest", repo, "--db", db, "--name", "t/t"));
  assert.equal(first.commits, 7);
  const stats = JSON.parse(run("stats", "--db", db));
  assert.equal(stats.commits, 7); assert.equal(stats.touched_edges, first.touched);
  assert.equal(second.touched, first.touched);
  const brief = JSON.parse(run("brief", "lib/a.js", "--db", db));
  assert.deepEqual(brief.tests_to_run, ["test/a.test.js"]);
  assert.ok(brief.fragility["lib/a.js"].changes_later_repaired >= 1);
});

test("unknown file exits 3 with a JSON error", () => {
  const repo = fixture(); const db = join(mkdtempSync(join(tmpdir(), "ripple-db-")), "t.rl");
  run("ingest", repo, "--db", db);
  try { run("brief", "lib/missing-a.js", "--db", db); assert.fail("should exit 3"); }
  catch (e) { assert.equal(e.status, 3); assert.match(String(e.stderr), /file not in the graph/); }
});

test("brief on the committed store opens it read-only and leaves it unchanged", () => {
  const db = new URL("../data/fastify.rl", import.meta.url).pathname;
  const before = execFileSync("cksum", [db], { encoding: "utf8" });
  const brief = JSON.parse(run("brief", "lib/route.js", "--db", db, "--limit", "3"));
  assert.ok(brief.also_change.length + brief.tests_to_run.length > 0);
  assert.equal(execFileSync("cksum", [db], { encoding: "utf8" }), before);
});
