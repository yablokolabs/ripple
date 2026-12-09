---
name: ripple
description: Before editing a file in a repo that has a Ripple graph, get the files, tests and owners that usually change with it, plus how often changes to it were followed by bug fixes. Use before any multi-file edit or refactor.
---

# Ripple

Ripple answers one question from git history: if I change this file, what else usually changes?

## When to use

Run it once per task, after you know which file you will edit and before you edit it.

```
ripple brief <file> [<file>...] --db data/<repo>.rl
```

The store opens read-only. The output is JSON:

- `also_change`: source files that changed in the same commits as your file, ranked 0 to 1. Each has `evidence`, the past commits that changed both.
- `tests_to_run`: test files from the same ranking.
- `fragility`: how many past changes to the file were followed by a bug-fix within 30 days.
- `owners`: who changed it most.
- `caution`: set when `repair_rate` is 0.15 or more.

## Rules

- Treat `also_change` as a checklist to read, not a list to edit. Open each file and decide.
- Run the files in `tests_to_run` before you finish.
- Exit code 3 means the path is not in the graph. The error lists close matches.
- The ranking is a heuristic. On held-out history the right file is in the top 5 about 38% of the time, so a missing file in the list means nothing.

## Build a graph for another repo

```
ripple ingest <path-to-git-repo> --db data/<name>.rl --name owner/repo
```
