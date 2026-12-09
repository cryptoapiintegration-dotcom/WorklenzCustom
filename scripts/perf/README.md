# 9-Level Subtask Performance & Hallmark Verification

Reproducible scripts for seeding a 9-level hierarchy dataset, measuring API and browser task-list performance, and running Hallmark UI checks.

## Dataset (`seed-9-levels.sql`)

- 300 active top-level tasks (`Top Task 021`..`Top Task 300` plus 20 chain roots `Chain 01 - L1`..`Chain 20 - L1`).
- 20 chains of 9 levels with 3 children per level (levels 2..9 = 480 active subtasks; 780 active tasks total).
- 60 tasks assigned to the benchmark user (20 top-level + 40 nested subtasks across levels 2..9) for `GET /api/v1/home/tasks`.
- 1 archived 9-level chain (`Archived Chain - L1`..`L9`) for archived-mode verification.

## Running in CI

Trigger `.github/workflows/subtask-depth-perf-hallmark.yaml` via `workflow_dispatch` (or automatically on PRs touching task-list / task-drawer / perf files). It runs the identical seed and measurements against `main` and against the branch (list open, list expand L1..L9, task drawer open `tasks/info` + `sub-tasks`, drawer expand L1..L9, Home -> My tasks, browser `worklenz-project-view-to-task-list-rows`), verifies 9-level expansion in both the list and the task drawer, uploads the JSON/Markdown comparison and 8-width Hallmark screenshots (light/dark list, drawer 9-level tree, drawer level 9) as artifacts, and enforces the `p50_branch <= p50_main + 10%` gate for list open and task drawer open.
