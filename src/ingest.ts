import { execFileSync } from "node:child_process";
import { Database, type Conn } from "./db.js";

export const BULK_FILES = 40; // commits touching more files than this are mass edits, not coupling evidence
const REPAIR_WINDOW_S = 30 * 86400;
const FIX_RE = /^(fix|revert|hotfix)\b|\bregression\b|\bbug\b/i;

export interface ParsedCommit {
  sha: string; ts: number; author: string; subject: string; refs: number[]; kind: string;
  files: { path: string; op: string }[]; bulk: boolean;
}

const git = (repo: string, args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 30 });

export function classifyFile(p: string): string {
  if (/(^|\/)(test|tests|__tests__|spec)\//.test(p) || /\.(test|spec)\.[a-z]+$/.test(p)) return "test";
  if (/\.(md|txt|rst)$/.test(p) || /(^|\/)docs?\//.test(p)) return "doc";
  if (/\.d\.ts$/.test(p)) return "types";
  return "src";
}

export function classifyCommit(subject: string): string {
  if (/^revert\b/i.test(subject)) return "revert";
  if (FIX_RE.test(subject)) return "fix";
  if (/^(feat|add)\b/i.test(subject)) return "feat";
  if (/^(chore|ci|build|bump|docs|test|refactor|style)\b/i.test(subject)) return "chore";
  return "other";
}

/** Parse `git log` newest-first. Renames are followed: old paths resolve to their newest name. */
export function parseLog(repo: string, since?: string): ParsedCommit[] {
  const args = ["log", "--no-merges", "-M", "--name-status", "--format=%x1e%H%x1f%at%x1f%an%x1f%s%x1f%b%x1d"];
  if (since) args.push(`--since=${since}`);
  const raw = git(repo, args);
  const canon = new Map<string, string>();
  const resolve = (p: string) => { let q = p; for (let i = 0; i < 50 && canon.has(q); i++) q = canon.get(q)!; return q; };
  const out: ParsedCommit[] = [];
  for (const rec of raw.split("\x1e").slice(1)) {
    const [head, tail = ""] = rec.split("\x1d");
    const [sha, ts, author, subject, body = ""] = head.split("\x1f");
    const files: { path: string; op: string }[] = [];
    for (const line of tail.split("\n")) {
      if (!line.trim()) continue;
      const parts = line.split("\t");
      const st = parts[0][0];
      if (st === "R" || st === "C") {
        const [, from, to] = parts;
        const dst = resolve(to);
        if (st === "R") canon.set(from, dst);
        files.push({ path: dst, op: st });
      } else files.push({ path: resolve(parts[1]), op: st });
    }
    const refs = [...new Set([...(subject + " " + body).matchAll(/#(\d{1,6})\b/g)].map((m) => Number(m[1])))];
    const uniq = new Map(files.map((f) => [f.path, f]));
    out.push({ sha, ts: Number(ts), author, subject: subject.slice(0, 200), refs, kind: classifyCommit(subject),
      files: [...uniq.values()], bulk: uniq.size > BULK_FILES });
  }
  return out;
}

const batches = <T,>(xs: T[], n: number): T[][] => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, (i + 1) * n));

export interface IngestStats { commits: number; files: number; touched: number; refs: number; repairs: number; ms: number }

/** Idempotent: every write is a MERGE, so re-running on the same repo changes nothing. */
export function ingest(conn: Conn, repo: string, repoName: string, since?: string): IngestStats {
  const t0 = Date.now();
  const commits = parseLog(repo, since);
  const alive = new Set(git(repo, ["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").filter(Boolean));
  const head = git(repo, ["rev-parse", "HEAD"]).trim();

  // REPAIRS: a fix/revert commit repairs the latest earlier non-fix commit that touched the same file within 30 days.
  const chrono = [...commits].reverse();
  const lastByFile = new Map<string, ParsedCommit>();
  const repairs = new Map<string, { fix: string; fixed: string; days: number }>();
  for (const c of chrono) {
    if (c.bulk) continue;
    const isFix = c.kind === "fix" || c.kind === "revert";
    for (const f of c.files) {
      const prev = lastByFile.get(f.path);
      if (isFix && prev && prev.kind !== "fix" && prev.kind !== "revert" && c.ts - prev.ts <= REPAIR_WINDOW_S) {
        repairs.set(c.sha + prev.sha, { fix: c.sha, fixed: prev.sha, days: Math.round((c.ts - prev.ts) / 86400) });
      }
      if (!isFix) lastByFile.set(f.path, c);
    }
  }

  conn.begin();
  conn.query("CREATE INDEX IF NOT EXISTS FOR (c:Commit) ON (c.sha)");
  conn.query("CREATE INDEX IF NOT EXISTS FOR (f:File) ON (f.path)");
  conn.query("CREATE INDEX IF NOT EXISTS FOR (r:Ref) ON (r.num)");
  conn.query("CREATE INDEX IF NOT EXISTS FOR (a:Author) ON (a.name)");
  conn.query("MERGE (r:Repo {name:$n}) SET r.head=$h", { n: repoName, h: head });

  const allFiles = new Map<string, string>();
  for (const c of commits) for (const f of c.files) allFiles.set(f.path, classifyFile(f.path));
  for (const b of batches([...allFiles], 2000))
    conn.query("UNWIND $rows AS r MERGE (f:File {path:r.p}) SET f.kind=r.k, f.alive=r.a",
      { rows: b.map(([p, k]) => ({ p, k, a: alive.has(p) })) });

  for (const b of batches(commits, 1000)) {
    conn.query(`UNWIND $rows AS r MERGE (c:Commit {sha:r.sha})
      SET c.ts=r.ts, c.subject=r.subject, c.kind=r.kind, c.bulk=r.bulk, c.nfiles=r.n
      MERGE (a:Author {name:r.author}) MERGE (a)-[:AUTHORED]->(c)`,
      { rows: b.map((c) => ({ ...c, n: c.files.length })) });
  }
  const touches = commits.flatMap((c) => c.files.map((f) => ({ sha: c.sha, p: f.path, op: f.op })));
  for (const b of batches(touches, 2000))
    conn.query("UNWIND $rows AS r MATCH (c:Commit {sha:r.sha}) MATCH (f:File {path:r.p}) MERGE (c)-[x:TOUCHED]->(f) SET x.op=r.op", { rows: b });
  const refRows = commits.flatMap((c) => c.refs.map((n) => ({ sha: c.sha, n })));
  for (const b of batches(refRows, 2000))
    conn.query("UNWIND $rows AS r MATCH (c:Commit {sha:r.sha}) MERGE (i:Ref {num:r.n}) MERGE (c)-[:REFERENCES]->(i)", { rows: b });
  for (const b of batches([...repairs.values()], 2000))
    conn.query("UNWIND $rows AS r MATCH (a:Commit {sha:r.fix}) MATCH (b:Commit {sha:r.fixed}) MERGE (a)-[x:REPAIRS]->(b) SET x.days=r.days", { rows: b });
  // Cache per-file churn (non-bulk commits) so the scorer can discount hub files.
  conn.query("MATCH (f:File) SET f.churn = size([(f)<-[:TOUCHED]-(c:Commit) WHERE c.bulk = false | c])");
  conn.commit();
  return { commits: commits.length, files: allFiles.size, touched: touches.length, refs: refRows.length, repairs: repairs.size, ms: Date.now() - t0 };
}
