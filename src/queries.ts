import { rows, type Conn, type Row } from "./db.js";

const DAY = 86400;
export interface Weights { tauDays: number; issue: number; fallout: number }
/** Defaults chosen on a validation slice (60-80% of history), never on the test slice. The issue hop scored lower there, so it is opt-in. */
export const DEFAULTS: Weights = { tauDays: 365, issue: 0, fallout: 0 };

export interface Suggestion {
  path: string; kind: string; score: number; commits: number; issues: number; last: string | null; via: string[];
  evidence?: { sha: string; subject: string; date: string }[]; issueRefs?: number[];
}

const iso = (ts: number | null) => (ts ? new Date(ts * 1000).toISOString().slice(0, 10) : null);

/** Hop 1: files that were committed together with a seed (commit -> file), recency-weighted. */
const COCHANGE = `
MATCH (f:File)<-[:TOUCHED]-(c:Commit)-[:TOUCHED]->(g:File)
WHERE f.path IN $seeds AND NOT g.path IN $seeds AND c.bulk = false AND c.ts < $asof AND (NOT $aliveOnly OR g.alive)
WITH g, count(DISTINCT c) AS n, sum(exp(-($asof - c.ts) / $tau)) AS w, max(c.ts) AS last
RETURN g.path AS path, g.kind AS kind, n, w, last,
       size([(g)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $asof | x]) AS churn`;

/** Hop 2: files touched by *other* commits that reference the same issue/PR as a commit that touched a seed. */
const VIA_ISSUE = `
MATCH (f:File)<-[:TOUCHED]-(c:Commit)-[:REFERENCES]->(i:Ref)<-[:REFERENCES]-(c2:Commit)-[:TOUCHED]->(g:File)
WHERE f.path IN $seeds AND NOT g.path IN $seeds AND c2 <> c AND c.bulk = false AND c2.bulk = false
  AND c.ts < $asof AND c2.ts < $asof AND (NOT $aliveOnly OR g.alive)
WITH g, count(DISTINCT i) AS issues, sum(exp(-($asof - c2.ts) / $tau)) AS w, max(c2.ts) AS last, collect(DISTINCT i.num)[0..3] AS nums
RETURN g.path AS path, g.kind AS kind, issues, w, last, nums,
       size([(g)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $asof | x]) AS churn`;

/** Hop 3: files touched by bug-fix commits that repaired an earlier change to a seed. */
const FALLOUT = `
MATCH (f:File)<-[:TOUCHED]-(c0:Commit)<-[:REPAIRS]-(fx:Commit)-[:TOUCHED]->(g:File)
WHERE f.path IN $seeds AND NOT g.path IN $seeds AND fx.bulk = false AND fx.ts < $asof AND (NOT $aliveOnly OR g.alive)
WITH g, count(DISTINCT fx) AS fixes, sum(exp(-($asof - fx.ts) / $tau)) AS w, max(fx.ts) AS last
RETURN g.path AS path, g.kind AS kind, fixes, w, last,
       size([(g)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $asof | x]) AS churn`;

export interface SuggestOpts { raw?: boolean; asof?: number; limit?: number; aliveOnly?: boolean; weights?: Partial<Weights> }

/** Rank files that usually change with `seeds`. Pure Cypher traversal; scoring is a cosine-style discount of hub files. */
export function suggest(conn: Conn, seeds: string[], opts: SuggestOpts = {}): Suggestion[] {
  const w = { ...DEFAULTS, ...opts.weights };
  const asof = opts.asof ?? Number(rows(conn, "MATCH (c:Commit) RETURN max(c.ts) AS t")[0]?.t ?? 0) + 1;
  const p = { seeds, asof, tau: w.tauDays * DAY, aliveOnly: opts.aliveOnly ?? true };
  const acc = new Map<string, Suggestion>();
  const get = (r: Row): Suggestion => {
    let s = acc.get(r.path);
    if (!s) acc.set(r.path, (s = { path: r.path, kind: r.kind, score: 0, commits: 0, issues: 0, last: null, via: [] }));
    const l = iso(Number(r.last)); if (l && (!s.last || l > s.last)) s.last = l;
    return s;
  };
  const norm = (r: Row) => 1 / Math.sqrt(Math.max(1, Number(r.churn)));
  for (const r of rows(conn, COCHANGE, p)) { const s = get(r); s.score += Number(r.w) * norm(r); s.commits = Number(r.n); s.via.push("commit"); }
  if (w.issue > 0)
    for (const r of rows(conn, VIA_ISSUE, p)) { const s = get(r); s.score += w.issue * Number(r.w) * norm(r); s.issues = Number(r.issues); s.issueRefs = r.nums.map(Number); s.via.push("issue"); }
  if (w.fallout > 0)
    for (const r of rows(conn, FALLOUT, p)) { const s = get(r); s.score += w.fallout * Number(r.w) * norm(r); s.via.push("fallout"); }
  const ranked = [...acc.values()].sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, opts.limit ?? 10);
  const top = ranked[0]?.score || 1;
  return opts.raw ? ranked : ranked.map((s) => ({ ...s, score: Math.round((1000 * s.score) / top) / 1000 }));
}

export function evidence(conn: Conn, seeds: string[], target: string, n = 2) {
  return rows(conn,
    `MATCH (f:File)<-[:TOUCHED]-(c:Commit)-[:TOUCHED]->(g:File {path:$t}) WHERE f.path IN $seeds
     RETURN DISTINCT c.sha AS sha, c.subject AS subject, c.ts AS ts ORDER BY ts DESC LIMIT $n`, { seeds, t: target, n })
    .map((r) => ({ sha: String(r.sha).slice(0, 8), subject: r.subject as string, date: iso(Number(r.ts))! }));
}

export function fragility(conn: Conn, seed: string) {
  const one = (q: string) => Number(rows(conn, q, { s: seed })[0]?.n ?? 0);
  const touched = one("MATCH (:File {path:$s})<-[:TOUCHED]-(c:Commit) RETURN count(c) AS n");
  const repaired = one("MATCH (:File {path:$s})<-[:TOUCHED]-(c:Commit)<-[:REPAIRS]-(:Commit) RETURN count(DISTINCT c) AS n");
  const recent = rows(conn,
    `MATCH (:File {path:$s})<-[:TOUCHED]-(c:Commit)<-[x:REPAIRS]-(fx:Commit)
     RETURN fx.sha AS sha, fx.subject AS subject, fx.ts AS ts, x.days AS days ORDER BY ts DESC LIMIT 3`, { s: seed })
    .map((r) => ({ sha: String(r.sha).slice(0, 8), subject: r.subject as string, date: iso(Number(r.ts))!, days_after_change: Number(r.days) }));
  return { commits: touched, changes_later_repaired: repaired, repair_rate: touched ? Math.round((100 * repaired) / touched) / 100 : 0, recent_repairs: recent };
}

export function owners(conn: Conn, seeds: string[], limit = 3) {
  return rows(conn,
    `MATCH (a:Author)-[:AUTHORED]->(c:Commit)-[:TOUCHED]->(f:File) WHERE f.path IN $seeds
     RETURN a.name AS author, count(DISTINCT c) AS commits, max(c.ts) AS last ORDER BY commits DESC LIMIT $n`, { seeds, n: limit })
    .map((r) => ({ author: r.author as string, commits: Number(r.commits), last_commit: iso(Number(r.last))! }));
}

export function fileExists(conn: Conn, path: string) {
  return rows(conn, "MATCH (f:File {path:$p}) RETURN f.path AS p, f.alive AS alive", { p: path })[0] ?? null;
}

/** Similar paths for a typo or a moved file, so an agent gets an actionable error instead of an empty list. */
export function similarPaths(conn: Conn, path: string, n = 5) {
  const base = path.split("/").pop()!.replace(/\.[^.]+$/, "");
  return rows(conn, "MATCH (f:File) WHERE f.alive AND f.path CONTAINS $b RETURN f.path AS p ORDER BY f.churn DESC LIMIT $n", { b: base, n }).map((r) => r.p as string);
}

export function stats(conn: Conn) {
  const one = (q: string) => Number(rows(conn, q)[0]?.n ?? 0);
  const repo = rows(conn, "MATCH (r:Repo) RETURN r.name AS name, r.head AS head")[0] ?? {};
  const span = rows(conn, "MATCH (c:Commit) RETURN min(c.ts) AS a, max(c.ts) AS b")[0] ?? {};
  return {
    repo: repo.name, head: String(repo.head ?? "").slice(0, 8),
    commits: one("MATCH (c:Commit) RETURN count(c) AS n"), files: one("MATCH (f:File) RETURN count(f) AS n"),
    authors: one("MATCH (a:Author) RETURN count(a) AS n"), refs: one("MATCH (r:Ref) RETURN count(r) AS n"),
    touched_edges: one("MATCH ()-[x:TOUCHED]->() RETURN count(x) AS n"), repair_edges: one("MATCH ()-[x:REPAIRS]->() RETURN count(x) AS n"),
    history: `${iso(Number(span.a))} .. ${iso(Number(span.b))}`,
  };
}
