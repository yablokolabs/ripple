#!/usr/bin/env node
import { existsSync } from "node:fs";
import { Database, open, rows } from "./db.js";
import { ingest } from "./ingest.js";
import { suggest, evidence, fragility, owners, fileExists, similarPaths, stats, DEFAULTS } from "./queries.js";
import { buildCases, score, baselines, ripple, tune } from "./eval.js";
import { writeExplorer } from "./explore.js";

const USAGE = `ripple: what usually changes with the file you are about to edit

  ripple ingest <git-repo> --db <store.rl> [--name owner/repo]   build the graph from git history
  ripple brief  <file...>  --db <store.rl> [--limit 8] [--issue-weight 0.5]   JSON briefing for an agent (read-only)
  ripple stats  --db <store.rl>
  ripple eval   --db <store.rl> [--tune]      held-out check: last 20% of history vs baselines
  ripple explore <file> --db <store.rl> --out ripple.html   self-contained graph page

Exit codes: 0 ok, 1 runtime failure, 2 usage error, 3 file not in the graph.`;

function parse(argv: string[]) {
  const pos: string[] = []; const f: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const k = a.slice(2); const nx = argv[i + 1]; if (nx && !nx.startsWith("--")) { f[k] = nx; i++; } else f[k] = true; } else pos.push(a);
  }
  return { pos, f };
}
const die = (msg: string, code = 2): never => { console.error(JSON.stringify({ error: msg })); process.exit(code); };
const pct = (x: number) => (100 * x).toFixed(1) + "%";

const [cmd, ...rest] = process.argv.slice(2);
const { pos, f } = parse(rest);
const dbPath = typeof f.db === "string" ? f.db : "";
if (!cmd || cmd === "help" || cmd === "--help") { console.log(USAGE); process.exit(0); }
if (!dbPath) die("--db <store.rl> is required");

try {
  if (cmd === "ingest") {
    const repo = pos[0]; if (!repo) die("ingest needs a git repo path");
    const db = Database.open(dbPath); const conn = db.connect();
    const s = ingest(conn, repo, typeof f.name === "string" ? f.name : repo.split("/").pop()!);
    db.checkpoint(); db.close();
    console.log(JSON.stringify(s));
  } else {
    if (!existsSync(dbPath)) die(`store not found: ${dbPath}. Run ripple ingest first.`);
    const { conn } = open(dbPath);
    if (cmd === "stats") console.log(JSON.stringify(stats(conn), null, 2));
    else if (cmd === "brief") {
      if (!pos.length) die("brief needs at least one file path");
      const known = pos.filter((p) => fileExists(conn, p));
      const unknown = pos.filter((p) => !known.includes(p));
      if (!known.length) { console.error(JSON.stringify({ error: "file not in the graph", paths: unknown, did_you_mean: unknown.flatMap((p) => similarPaths(conn, p)) })); process.exit(3); }
      const limit = Number(f.limit ?? 8);
      const weights = f["issue-weight"] ? { issue: Number(f["issue-weight"]) } : {};
      const also = suggest(conn, known, { limit, weights }).map((s) => ({ ...s, evidence: evidence(conn, known, s.path) }));
      const frag = Object.fromEntries(known.map((p) => [p, fragility(conn, p)]));
      const caution = Object.entries(frag).filter(([, v]) => v.commits >= 5 && v.repair_rate >= 0.15)
        .map(([p, v]) => `${p}: ${Math.round(v.repair_rate * 100)}% of its ${v.commits} changes were followed by a bug-fix within 30 days`);
      console.log(JSON.stringify({
        seeds: known, unknown_paths: unknown, graph: stats(conn).repo,
        also_change: also.filter((s) => s.kind !== "test"),
        tests_to_run: also.filter((s) => s.kind === "test").map((s) => s.path),
        fragility: frag, owners: owners(conn, known), caution,
        note: "Ranked by recency-weighted co-change, hub files discounted. Evidence lists the past commits that changed both files.",
        truncated: also.length >= limit,
      }, null, 2));
    } else if (cmd === "explore") {
      const seed = pos[0]; if (!seed || !fileExists(conn, seed)) die("explore needs a file that is in the graph", 3);
      const out = typeof f.out === "string" ? f.out : "ripple.html";
      writeExplorer(conn, seed, out); console.log(JSON.stringify({ wrote: out }));
    } else if (cmd === "eval") {
      if (f.tune) {
        const val = buildCases(conn, 0.6, 0.8).slice(0, 150);
        for (const g of tune(conn, val)) console.log(JSON.stringify(g.w), `recall@5 ${pct(g.m.recall5)}  hit@5 ${pct(g.m.hit5)}`);
      } else {
        const cases = buildCases(conn, 0.8, 1);
        const table: [string, ReturnType<typeof score>][] = [
          ...Object.entries(baselines).map(([n, r]) => [n, score(conn, cases, r)] as [string, ReturnType<typeof score>]),
          ["ripple (commit coupling)", score(conn, cases, ripple(DEFAULTS))],
          ["ripple + issue hop", score(conn, cases, ripple({ ...DEFAULTS, issue: 0.5 }))],
        ];
        console.log(`Held-out: ${cases.length} commits from the newest 20% of history. Seed = the busiest pre-existing file of the commit; truth = its other pre-existing files.\n`);
        console.log("method".padEnd(28), "hit@5".padStart(8), "recall@5".padStart(9), "recall@10".padStart(10), "MRR".padStart(6));
        for (const [n, m] of table) console.log(n.padEnd(28), pct(m.hit5).padStart(8), pct(m.recall5).padStart(9), pct(m.recall10).padStart(10), m.mrr.toFixed(2).padStart(6));
        console.log("\n" + JSON.stringify({ cases: cases.length, results: Object.fromEntries(table) }));
      }
    } else die(`unknown command: ${cmd}`);
  }
} catch (e) { die(String((e as Error).message ?? e), 1); }
void rows;
