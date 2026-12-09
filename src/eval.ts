import { rows, type Conn } from "./db.js";
import { suggest, DEFAULTS, type Weights } from "./queries.js";

export interface EvalCase { sha: string; ts: number; seed: string; truth: string[] }
export interface Metrics { n: number; hit5: number; recall5: number; recall10: number; mrr: number }

/** Build leave-one-commit-out cases: seed = busiest pre-existing file of a commit, truth = its other pre-existing files. */
export function buildCases(conn: Conn, from: number, to: number): EvalCase[] {
  const commits = rows(conn, `MATCH (c:Commit) WHERE c.bulk = false AND c.nfiles >= 2 AND c.nfiles <= 12 RETURN c.sha AS sha, c.ts AS ts ORDER BY ts, sha`);
  const slice = commits.slice(Math.floor(commits.length * from), Math.floor(commits.length * to));
  const out: EvalCase[] = [];
  for (const c of slice) {
    const files = rows(conn,
      `MATCH (:Commit {sha:$s})-[:TOUCHED]->(f:File)
       RETURN f.path AS path, size([(f)<-[:TOUCHED]-(x:Commit) WHERE x.bulk = false AND x.ts < $ts | x]) AS prior`, { s: c.sha, ts: c.ts })
      .filter((f) => Number(f.prior) > 0)  // a file that did not exist yet cannot be predicted from history
      .sort((a, b) => Number(b.prior) - Number(a.prior) || String(a.path).localeCompare(String(b.path)));
    if (files.length >= 2) out.push({ sha: c.sha as string, ts: Number(c.ts), seed: files[0].path, truth: files.slice(1).map((f) => f.path as string) });
  }
  return out;
}

export type Ranker = (conn: Conn, seed: string, asof: number) => string[];

const history = (conn: Conn, asof: number) =>
  rows(conn, "MATCH (f:File)<-[:TOUCHED]-(c:Commit) WHERE c.bulk = false AND c.ts < $a RETURN f.path AS p, count(c) AS n ORDER BY n DESC, p", { a: asof }).map((r) => r.p as string);

const dirOf = (p: string) => p.split("/").slice(0, -1).join("/");
const stem = (p: string) => p.split("/").pop()!.replace(/\.(test|spec)\./, ".").replace(/\.[^.]+$/, "");

export const baselines: Record<string, Ranker> = {
  // Context stuffing: the files that change most overall.
  "global churn": (c, seed, asof) => history(c, asof).filter((p) => p !== seed).slice(0, 10),
  // Directory proximity, busiest first.
  "same directory": (c, seed, asof) => history(c, asof).filter((p) => p !== seed && dirOf(p) === dirOf(seed)).slice(0, 10),
  // What a developer greps for: same file stem anywhere (lib/foo.js <-> test/foo.test.js), then same directory.
  "name match + dir": (c, seed, asof) => {
    const h = history(c, asof).filter((p) => p !== seed);
    return [...h.filter((p) => stem(p) === stem(seed)), ...h.filter((p) => stem(p) !== stem(seed) && dirOf(p) === dirOf(seed))].slice(0, 10);
  },
};

export const ripple = (weights: Partial<Weights>): Ranker => (c, seed, asof) =>
  suggest(c, [seed], { asof, limit: 10, aliveOnly: false, weights, raw: true }).map((s) => s.path);

export function score(conn: Conn, cases: EvalCase[], rank: Ranker): Metrics {
  let hit5 = 0, r5 = 0, r10 = 0, mrr = 0;
  for (const k of cases) {
    const got = rank(conn, k.seed, k.ts);
    const truth = new Set(k.truth);
    const at = (n: number) => got.slice(0, n).filter((p) => truth.has(p)).length;
    if (at(5) > 0) hit5++;
    r5 += at(5) / truth.size; r10 += at(10) / truth.size;
    const first = got.findIndex((p) => truth.has(p));
    if (first >= 0) mrr += 1 / (first + 1);
  }
  const n = cases.length || 1;
  return { n: cases.length, hit5: hit5 / n, recall5: r5 / n, recall10: r10 / n, mrr: mrr / n };
}

export function tune(conn: Conn, cases: EvalCase[]) {
  const grid: { w: Weights; m: Metrics }[] = [];
  for (const tauDays of [365, 100000]) for (const issue of [0, 0.5, 1]) for (const fallout of [0])
    grid.push({ w: { tauDays, issue, fallout }, m: score(conn, cases, ripple({ tauDays, issue, fallout })) });
  return grid.sort((a, b) => b.m.recall5 - a.m.recall5);
}

export { DEFAULTS };
