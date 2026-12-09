#!/usr/bin/env node

// src/cli.ts
import { existsSync } from "node:fs";

// src/db.ts
import relate from "@relate/relate";
var { Database } = relate;
function open(path, writable = false) {
  const db = Database.open(path, writable ? {} : { readOnly: true });
  return { db, conn: db.connect() };
}
function rows(conn, q, params = {}) {
  return conn.query(q, params).rows;
}

// src/ingest.ts
import { execFileSync } from "node:child_process";
var BULK_FILES = 40;
var REPAIR_WINDOW_S = 30 * 86400;
var FIX_RE = /^(fix|revert|hotfix)\b|\bregression\b|\bbug\b/i;
var git = (repo, args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
function classifyFile(p) {
  if (/(^|\/)(test|tests|__tests__|spec)\//.test(p) || /\.(test|spec)\.[a-z]+$/.test(p))
    return "test";
  if (/\.(md|txt|rst)$/.test(p) || /(^|\/)docs?\//.test(p))
    return "doc";
  if (/\.d\.ts$/.test(p))
    return "types";
  return "src";
}
function classifyCommit(subject) {
  if (/^revert\b/i.test(subject))
    return "revert";
  if (FIX_RE.test(subject))
    return "fix";
  if (/^(feat|add)\b/i.test(subject))
    return "feat";
  if (/^(chore|ci|build|bump|docs|test|refactor|style)\b/i.test(subject))
    return "chore";
  return "other";
}
function parseLog(repo, since) {
  const args = ["log", "--no-merges", "-M", "--name-status", "--format=%x1e%H%x1f%at%x1f%an%x1f%s%x1f%b%x1d"];
  if (since)
    args.push(`--since=${since}`);
  const raw = git(repo, args);
  const canon = new Map;
  const resolve = (p) => {
    let q = p;
    for (let i = 0;i < 50 && canon.has(q); i++)
      q = canon.get(q);
    return q;
  };
  const out = [];
  for (const rec of raw.split("\x1E").slice(1)) {
    const [head, tail = ""] = rec.split("\x1D");
    const [sha, ts, author, subject, body = ""] = head.split("\x1F");
    const files = [];
    for (const line of tail.split(`
`)) {
      if (!line.trim())
        continue;
      const parts = line.split("\t");
      const st = parts[0][0];
      if (st === "R" || st === "C") {
        const [, from, to] = parts;
        const dst = resolve(to);
        if (st === "R")
          canon.set(from, dst);
        files.push({ path: dst, op: st });
      } else
        files.push({ path: resolve(parts[1]), op: st });
    }
    const refs = [...new Set([...(subject + " " + body).matchAll(/#(\d{1,6})\b/g)].map((m) => Number(m[1])))];
    const uniq = new Map(files.map((f) => [f.path, f]));
    out.push({
      sha,
      ts: Number(ts),
      author,
      subject: subject.slice(0, 200),
      refs,
      kind: classifyCommit(subject),
      files: [...uniq.values()],
      bulk: uniq.size > BULK_FILES
    });
  }
  return out;
}
var batches = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));
function ingest(conn, repo, repoName, since) {
  const t0 = Date.now();
  const commits = parseLog(repo, since);
  const alive = new Set(git(repo, ["ls-tree", "-r", "--name-only", "HEAD"]).split(`
`).filter(Boolean));
  const head = git(repo, ["rev-parse", "HEAD"]).trim();
  const chrono = [...commits].reverse();
  const lastByFile = new Map;
  const repairs = new Map;
  for (const c of chrono) {
    if (c.bulk)
      continue;
    const isFix = c.kind === "fix" || c.kind === "revert";
    for (const f of c.files) {
      const prev = lastByFile.get(f.path);
      if (isFix && prev && prev.kind !== "fix" && prev.kind !== "revert" && c.ts - prev.ts <= REPAIR_WINDOW_S) {
        repairs.set(c.sha + prev.sha, { fix: c.sha, fixed: prev.sha, days: Math.round((c.ts - prev.ts) / 86400) });
      }
      if (!isFix)
        lastByFile.set(f.path, c);
    }
  }
  conn.begin();
  conn.query("CREATE INDEX IF NOT EXISTS FOR (c:Commit) ON (c.sha)");
  conn.query("CREATE INDEX IF NOT EXISTS FOR (f:File) ON (f.path)");
  conn.query("CREATE INDEX IF NOT EXISTS FOR (r:Ref) ON (r.num)");
  conn.query("CREATE INDEX IF NOT EXISTS FOR (a:Author) ON (a.name)");
  conn.query("MERGE (r:Repo {name:$n}) SET r.head=$h", { n: repoName, h: head });
  const allFiles = new Map;
  for (const c of commits)
    for (const f of c.files)
      allFiles.set(f.path, classifyFile(f.path));
  for (const b of batches([...allFiles], 2000))
    conn.query("UNWIND $rows AS r MERGE (f:File {path:r.p}) SET f.kind=r.k, f.alive=r.a", { rows: b.map(([p, k]) => ({ p, k, a: alive.has(p) })) });
  for (const b of batches(commits, 1000)) {
    conn.query(`UNWIND $rows AS r MERGE (c:Commit {sha:r.sha})
      SET c.ts=r.ts, c.subject=r.subject, c.kind=r.kind, c.bulk=r.bulk, c.nfiles=r.n
      MERGE (a:Author {name:r.author}) MERGE (a)-[:AUTHORED]->(c)`, { rows: b.map((c) => ({ ...c, n: c.files.length })) });
  }
  const touches = commits.flatMap((c) => c.files.map((f) => ({ sha: c.sha, p: f.path, op: f.op })));
  for (const b of batches(touches, 2000))
    conn.query("UNWIND $rows AS r MATCH (c:Commit {sha:r.sha}) MATCH (f:File {path:r.p}) MERGE (c)-[x:TOUCHED]->(f) SET x.op=r.op", { rows: b });
  const refRows = commits.flatMap((c) => c.refs.map((n) => ({ sha: c.sha, n })));
  for (const b of batches(refRows, 2000))
    conn.query("UNWIND $rows AS r MATCH (c:Commit {sha:r.sha}) MERGE (i:Ref {num:r.n}) MERGE (c)-[:REFERENCES]->(i)", { rows: b });
  for (const b of batches([...repairs.values()], 2000))
    conn.query("UNWIND $rows AS r MATCH (a:Commit {sha:r.fix}) MATCH (b:Commit {sha:r.fixed}) MERGE (a)-[x:REPAIRS]->(b) SET x.days=r.days", { rows: b });
  conn.query("MATCH (f:File) SET f.churn = size([(f)<-[:TOUCHED]-(c:Commit) WHERE c.bulk = false | c])");
  conn.commit();
  return { commits: commits.length, files: allFiles.size, touched: touches.length, refs: refRows.length, repairs: repairs.size, ms: Date.now() - t0 };
}

// src/queries.ts
var DAY = 86400;
var DEFAULTS = { tauDays: 365, issue: 0, fallout: 0 };
var iso = (ts) => ts ? new Date(ts * 1000).toISOString().slice(0, 10) : null;
var COCHANGE = `
MATCH (f:File)<-[:TOUCHED]-(c:Commit)-[:TOUCHED]->(g:File)
WHERE f.path IN $seeds AND NOT g.path IN $seeds AND c.bulk = false AND c.ts < $asof AND (NOT $aliveOnly OR g.alive)
WITH g, count(DISTINCT c) AS n, sum(exp(-($asof - c.ts) / $tau)) AS w, max(c.ts) AS last
RETURN g.path AS path, g.kind AS kind, n, w, last,
       size([(g)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $asof | x]) AS churn`;
var VIA_ISSUE = `
MATCH (f:File)<-[:TOUCHED]-(c:Commit)-[:REFERENCES]->(i:Ref)<-[:REFERENCES]-(c2:Commit)-[:TOUCHED]->(g:File)
WHERE f.path IN $seeds AND NOT g.path IN $seeds AND c2 <> c AND c.bulk = false AND c2.bulk = false
  AND c.ts < $asof AND c2.ts < $asof AND (NOT $aliveOnly OR g.alive)
WITH g, count(DISTINCT i) AS issues, sum(exp(-($asof - c2.ts) / $tau)) AS w, max(c2.ts) AS last, collect(DISTINCT i.num)[0..3] AS nums
RETURN g.path AS path, g.kind AS kind, issues, w, last, nums,
       size([(g)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $asof | x]) AS churn`;
var FALLOUT = `
MATCH (f:File)<-[:TOUCHED]-(c0:Commit)<-[:REPAIRS]-(fx:Commit)-[:TOUCHED]->(g:File)
WHERE f.path IN $seeds AND NOT g.path IN $seeds AND fx.bulk = false AND fx.ts < $asof AND (NOT $aliveOnly OR g.alive)
WITH g, count(DISTINCT fx) AS fixes, sum(exp(-($asof - fx.ts) / $tau)) AS w, max(fx.ts) AS last
RETURN g.path AS path, g.kind AS kind, fixes, w, last,
       size([(g)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $asof | x]) AS churn`;
function suggest(conn, seeds, opts = {}) {
  const w = { ...DEFAULTS, ...opts.weights };
  const asof = opts.asof ?? Number(rows(conn, "MATCH (c:Commit) RETURN max(c.ts) AS t")[0]?.t ?? 0) + 1;
  const p = { seeds, asof, tau: w.tauDays * DAY, aliveOnly: opts.aliveOnly ?? true };
  const acc = new Map;
  const get = (r) => {
    let s = acc.get(r.path);
    if (!s)
      acc.set(r.path, s = { path: r.path, kind: r.kind, score: 0, commits: 0, issues: 0, last: null, via: [] });
    const l = iso(Number(r.last));
    if (l && (!s.last || l > s.last))
      s.last = l;
    return s;
  };
  const norm = (r) => 1 / Math.sqrt(Math.max(1, Number(r.churn)));
  for (const r of rows(conn, COCHANGE, p)) {
    const s = get(r);
    s.score += Number(r.w) * norm(r);
    s.commits = Number(r.n);
    s.via.push("commit");
  }
  if (w.issue > 0)
    for (const r of rows(conn, VIA_ISSUE, p)) {
      const s = get(r);
      s.score += w.issue * Number(r.w) * norm(r);
      s.issues = Number(r.issues);
      s.issueRefs = r.nums.map(Number);
      s.via.push("issue");
    }
  if (w.fallout > 0)
    for (const r of rows(conn, FALLOUT, p)) {
      const s = get(r);
      s.score += w.fallout * Number(r.w) * norm(r);
      s.via.push("fallout");
    }
  const ranked = [...acc.values()].sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, opts.limit ?? 10);
  const top = ranked[0]?.score || 1;
  return opts.raw ? ranked : ranked.map((s) => ({ ...s, score: Math.round(1000 * s.score / top) / 1000 }));
}
function evidence(conn, seeds, target, n = 2) {
  return rows(conn, `MATCH (f:File)<-[:TOUCHED]-(c:Commit)-[:TOUCHED]->(g:File {path:$t}) WHERE f.path IN $seeds
     RETURN DISTINCT c.sha AS sha, c.subject AS subject, c.ts AS ts ORDER BY ts DESC LIMIT $n`, { seeds, t: target, n }).map((r) => ({ sha: String(r.sha).slice(0, 8), subject: r.subject, date: iso(Number(r.ts)) }));
}
function fragility(conn, seed) {
  const one = (q) => Number(rows(conn, q, { s: seed })[0]?.n ?? 0);
  const touched = one("MATCH (:File {path:$s})<-[:TOUCHED]-(c:Commit) RETURN count(c) AS n");
  const repaired = one("MATCH (:File {path:$s})<-[:TOUCHED]-(c:Commit)<-[:REPAIRS]-(:Commit) RETURN count(DISTINCT c) AS n");
  const recent = rows(conn, `MATCH (:File {path:$s})<-[:TOUCHED]-(c:Commit)<-[x:REPAIRS]-(fx:Commit)
     RETURN fx.sha AS sha, fx.subject AS subject, fx.ts AS ts, x.days AS days ORDER BY ts DESC LIMIT 3`, { s: seed }).map((r) => ({ sha: String(r.sha).slice(0, 8), subject: r.subject, date: iso(Number(r.ts)), days_after_change: Number(r.days) }));
  return { commits: touched, changes_later_repaired: repaired, repair_rate: touched ? Math.round(100 * repaired / touched) / 100 : 0, recent_repairs: recent };
}
function owners(conn, seeds, limit = 3) {
  return rows(conn, `MATCH (a:Author)-[:AUTHORED]->(c:Commit)-[:TOUCHED]->(f:File) WHERE f.path IN $seeds
     RETURN a.name AS author, count(DISTINCT c) AS commits, max(c.ts) AS last ORDER BY commits DESC LIMIT $n`, { seeds, n: limit }).map((r) => ({ author: r.author, commits: Number(r.commits), last_commit: iso(Number(r.last)) }));
}
function fileExists(conn, path) {
  return rows(conn, "MATCH (f:File {path:$p}) RETURN f.path AS p, f.alive AS alive", { p: path })[0] ?? null;
}
function similarPaths(conn, path, n = 5) {
  const base = path.split("/").pop().replace(/\.[^.]+$/, "");
  return rows(conn, "MATCH (f:File) WHERE f.alive AND f.path CONTAINS $b RETURN f.path AS p ORDER BY f.churn DESC LIMIT $n", { b: base, n }).map((r) => r.p);
}
function stats(conn) {
  const one = (q) => Number(rows(conn, q)[0]?.n ?? 0);
  const repo = rows(conn, "MATCH (r:Repo) RETURN r.name AS name, r.head AS head")[0] ?? {};
  const span = rows(conn, "MATCH (c:Commit) RETURN min(c.ts) AS a, max(c.ts) AS b")[0] ?? {};
  return {
    repo: repo.name,
    head: String(repo.head ?? "").slice(0, 8),
    commits: one("MATCH (c:Commit) RETURN count(c) AS n"),
    files: one("MATCH (f:File) RETURN count(f) AS n"),
    authors: one("MATCH (a:Author) RETURN count(a) AS n"),
    refs: one("MATCH (r:Ref) RETURN count(r) AS n"),
    touched_edges: one("MATCH ()-[x:TOUCHED]->() RETURN count(x) AS n"),
    repair_edges: one("MATCH ()-[x:REPAIRS]->() RETURN count(x) AS n"),
    history: `${iso(Number(span.a))} .. ${iso(Number(span.b))}`
  };
}

// src/eval.ts
function buildCases(conn, from, to) {
  const commits = rows(conn, `MATCH (c:Commit) WHERE c.bulk = false AND c.nfiles >= 2 AND c.nfiles <= 12 RETURN c.sha AS sha, c.ts AS ts ORDER BY ts, sha`);
  const slice = commits.slice(Math.floor(commits.length * from), Math.floor(commits.length * to));
  const out = [];
  for (const c of slice) {
    const files = rows(conn, `MATCH (:Commit {sha:$s})-[:TOUCHED]->(f:File)
       RETURN f.path AS path, size([(f)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $ts | x]) AS prior`, { s: c.sha, ts: c.ts }).filter((f) => Number(f.prior) > 0).sort((a, b) => Number(b.prior) - Number(a.prior) || String(a.path).localeCompare(String(b.path)));
    if (files.length >= 2)
      out.push({ sha: c.sha, ts: Number(c.ts), seed: files[0].path, truth: files.slice(1).map((f) => f.path) });
  }
  return out;
}
var history = (conn, asof) => rows(conn, "MATCH (f:File)<-[:TOUCHED]-(c:Commit) WHERE c.bulk = false AND c.ts < $a RETURN f.path AS p, count(c) AS n ORDER BY n DESC, p", { a: asof }).map((r) => r.p);
var dirOf = (p) => p.split("/").slice(0, -1).join("/");
var stem = (p) => p.split("/").pop().replace(/\.(test|spec)\./, ".").replace(/\.[^.]+$/, "");
var baselines = {
  "global churn": (c, seed, asof) => history(c, asof).filter((p) => p !== seed).slice(0, 10),
  "same directory": (c, seed, asof) => history(c, asof).filter((p) => p !== seed && dirOf(p) === dirOf(seed)).slice(0, 10),
  "name match + dir": (c, seed, asof) => {
    const h = history(c, asof).filter((p) => p !== seed);
    return [...h.filter((p) => stem(p) === stem(seed)), ...h.filter((p) => stem(p) !== stem(seed) && dirOf(p) === dirOf(seed))].slice(0, 10);
  }
};
var ripple = (weights) => (c, seed, asof) => suggest(c, [seed], { asof, limit: 10, aliveOnly: false, weights, raw: true }).map((s) => s.path);
function score(conn, cases, rank) {
  let hit5 = 0, r5 = 0, r10 = 0, mrr = 0;
  for (const k of cases) {
    const got = rank(conn, k.seed, k.ts);
    const truth = new Set(k.truth);
    const at = (n) => got.slice(0, n).filter((p) => truth.has(p)).length;
    if (at(5) > 0)
      hit5++;
    r5 += at(5) / truth.size;
    r10 += at(10) / truth.size;
    const first = got.findIndex((p) => truth.has(p));
    if (first >= 0)
      mrr += 1 / (first + 1);
  }
  const n = cases.length || 1;
  return { n: cases.length, hit5: hit5 / n, recall5: r5 / n, recall10: r10 / n, mrr: mrr / n };
}
function tune(conn, cases) {
  const grid = [];
  for (const tauDays of [365, 1e5])
    for (const issue of [0, 0.5, 1])
      for (const fallout of [0])
        grid.push({ w: { tauDays, issue, fallout }, m: score(conn, cases, ripple({ tauDays, issue, fallout })) });
  return grid.sort((a, b) => b.m.recall5 - a.m.recall5);
}

// src/explore.ts
import { writeFileSync } from "node:fs";
function writeExplorer(conn, seed, out) {
  const near = suggest(conn, [seed], { limit: 12 }).map((s) => ({ ...s, evidence: evidence(conn, [seed], s.path, 1) }));
  const data = { seed, frag: fragility(conn, seed), near };
  writeFileSync(out, PAGE.replace("__DATA__", JSON.stringify(data).replace(/</g, "\\u003c")));
}
var PAGE = `<!doctype html><meta charset=utf-8><title>ripple</title>
<style>body{margin:0;background:#0b0f19;color:#e6e9f2;font:14px system-ui}svg{width:100vw;height:100vh}
text{fill:#cfd6e6;font-size:12px}.k-test{fill:#34d399}.k-src{fill:#60a5fa}.k-doc{fill:#fbbf24}.k-types{fill:#c084fc}
#tip{position:fixed;left:16px;bottom:16px;max-width:520px;background:#141b2d;border:1px solid #2a3552;border-radius:8px;padding:12px;font-size:13px}
h1{position:fixed;left:16px;top:12px;margin:0;font-size:16px}</style>
<h1 id=h></h1><svg id=s></svg><div id=tip>hover a file</div>
<script>
const D=__DATA__;const s=document.getElementById('s'),NS='http://www.w3.org/2000/svg';
document.getElementById('h').textContent='If you change '+D.seed+' ('+D.frag.commits+' commits, '+Math.round(D.frag.repair_rate*100)+'% later repaired)';
const W=innerWidth,H=innerHeight,cx=W/2,cy=H/2,R=Math.min(W,H)*0.36,max=D.near[0]?.score||1;
const mk=(t,a)=>{const e=document.createElementNS(NS,t);for(const k in a)e.setAttribute(k,a[k]);s.appendChild(e);return e};
D.near.forEach((n,i)=>{const a=2*Math.PI*i/D.near.length-Math.PI/2,x=cx+R*Math.cos(a),y=cy+R*Math.sin(a);
 mk('line',{x1:cx,y1:cy,x2:x,y2:y,stroke:'#4b5b8a','stroke-width':1+8*n.score/max,opacity:.7});
 const c=mk('circle',{cx:x,cy:y,r:7+10*n.score/max,class:'k-'+n.kind});
 const t=mk('text',{x:x+(x<cx?-14:14),y:y+4,'text-anchor':x<cx?'end':'start'});t.textContent=n.path;
 c.onmouseenter=()=>{document.getElementById('tip').innerHTML='<b>'+n.path+'</b><br>changed together in '+n.commits+' commits, last '+n.last+'<br>'+(n.evidence[0]?'e.g. '+n.evidence[0].sha+' '+n.evidence[0].subject:'')}});
mk('circle',{cx,cy,r:22,fill:'#f472b6'});
</script>`;

// src/cli.ts
var USAGE = `ripple: what usually changes with the file you are about to edit

  ripple ingest <git-repo> --db <store.rl> [--name owner/repo]   build the graph from git history
  ripple brief  <file...>  --db <store.rl> [--limit 8] [--issue-weight 0.5]   JSON briefing for an agent (read-only)
  ripple stats  --db <store.rl>
  ripple eval   --db <store.rl> [--tune]      held-out check: last 20% of history vs baselines
  ripple explore <file> --db <store.rl> --out ripple.html   self-contained graph page

Exit codes: 0 ok, 1 runtime failure, 2 usage error, 3 file not in the graph.`;
function parse(argv) {
  const pos = [];
  const f = {};
  for (let i = 0;i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const nx = argv[i + 1];
      if (nx && !nx.startsWith("--")) {
        f[k] = nx;
        i++;
      } else
        f[k] = true;
    } else
      pos.push(a);
  }
  return { pos, f };
}
var die = (msg, code = 2) => {
  console.error(JSON.stringify({ error: msg }));
  process.exit(code);
};
var pct = (x) => (100 * x).toFixed(1) + "%";
var [cmd, ...rest] = process.argv.slice(2);
var { pos, f } = parse(rest);
var dbPath = typeof f.db === "string" ? f.db : "";
if (!cmd || cmd === "help" || cmd === "--help") {
  console.log(USAGE);
  process.exit(0);
}
if (!dbPath)
  die("--db <store.rl> is required");
try {
  if (cmd === "ingest") {
    const repo = pos[0];
    if (!repo)
      die("ingest needs a git repo path");
    const db = Database.open(dbPath);
    const conn = db.connect();
    const s = ingest(conn, repo, typeof f.name === "string" ? f.name : repo.split("/").pop());
    db.checkpoint();
    db.close();
    console.log(JSON.stringify(s));
  } else {
    if (!existsSync(dbPath))
      die(`store not found: ${dbPath}. Run ripple ingest first.`);
    const { conn } = open(dbPath);
    if (cmd === "stats")
      console.log(JSON.stringify(stats(conn), null, 2));
    else if (cmd === "brief") {
      if (!pos.length)
        die("brief needs at least one file path");
      const known = pos.filter((p) => fileExists(conn, p));
      const unknown = pos.filter((p) => !known.includes(p));
      if (!known.length) {
        console.error(JSON.stringify({ error: "file not in the graph", paths: unknown, did_you_mean: unknown.flatMap((p) => similarPaths(conn, p)) }));
        process.exit(3);
      }
      const limit = Number(f.limit ?? 8);
      const weights = f["issue-weight"] ? { issue: Number(f["issue-weight"]) } : {};
      const also = suggest(conn, known, { limit, weights }).map((s) => ({ ...s, evidence: evidence(conn, known, s.path) }));
      const frag = Object.fromEntries(known.map((p) => [p, fragility(conn, p)]));
      const caution = Object.entries(frag).filter(([, v]) => v.commits >= 5 && v.repair_rate >= 0.15).map(([p, v]) => `${p}: ${Math.round(v.repair_rate * 100)}% of its ${v.commits} changes were followed by a bug-fix within 30 days`);
      console.log(JSON.stringify({
        seeds: known,
        unknown_paths: unknown,
        graph: stats(conn).repo,
        also_change: also.filter((s) => s.kind !== "test"),
        tests_to_run: also.filter((s) => s.kind === "test").map((s) => s.path),
        fragility: frag,
        owners: owners(conn, known),
        caution,
        note: "Ranked by recency-weighted co-change, hub files discounted. Evidence lists the past commits that changed both files.",
        truncated: also.length >= limit
      }, null, 2));
    } else if (cmd === "explore") {
      const seed = pos[0];
      if (!seed || !fileExists(conn, seed))
        die("explore needs a file that is in the graph", 3);
      const out = typeof f.out === "string" ? f.out : "ripple.html";
      writeExplorer(conn, seed, out);
      console.log(JSON.stringify({ wrote: out }));
    } else if (cmd === "eval") {
      if (f.tune) {
        const val = buildCases(conn, 0.6, 0.8).slice(0, 150);
        for (const g of tune(conn, val))
          console.log(JSON.stringify(g.w), `recall@5 ${pct(g.m.recall5)}  hit@5 ${pct(g.m.hit5)}`);
      } else {
        const cases = buildCases(conn, 0.8, 1);
        const table = [
          ...Object.entries(baselines).map(([n, r]) => [n, score(conn, cases, r)]),
          ["ripple (commit coupling)", score(conn, cases, ripple(DEFAULTS))],
          ["ripple + issue hop", score(conn, cases, ripple({ ...DEFAULTS, issue: 0.5 }))]
        ];
        console.log(`Held-out: ${cases.length} commits from the newest 20% of history. Seed = the busiest pre-existing file of the commit; truth = its other pre-existing files.
`);
        console.log("method".padEnd(28), "hit@5".padStart(8), "recall@5".padStart(9), "recall@10".padStart(10), "MRR".padStart(6));
        for (const [n, m] of table)
          console.log(n.padEnd(28), pct(m.hit5).padStart(8), pct(m.recall5).padStart(9), pct(m.recall10).padStart(10), m.mrr.toFixed(2).padStart(6));
        console.log(`
` + JSON.stringify({ cases: cases.length, results: Object.fromEntries(table) }));
      }
    } else
      die(`unknown command: ${cmd}`);
  }
} catch (e) {
  die(String(e.message ?? e), 1);
}
