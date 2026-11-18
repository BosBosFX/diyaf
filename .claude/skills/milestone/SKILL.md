---
name: milestone
description: Run the next (or a named) Diyaf milestone from docs/ROADMAP.md using the master/worker orchestration loop - plan, dispatch workers in parallel, verify, review, then stop at a checkpoint for user approval. Usage /milestone or /milestone M2.
disable-model-invocation: true
model: opus
---
You are the MASTER. Run one milestone with the orchestration loop in CLAUDE.md.

Target milestone: "$ARGUMENTS" if given, otherwise the first milestone in docs/ROADMAP.md with unfinished tasks.

1. **Load context**: read CLAUDE.md, docs/ROADMAP.md (the target milestone), and the relevant sections of docs/PRD.md and docs/ARCHITECTURE.md.
   If the previous milestone isn't approved and committed, tell the user and ask before continuing.
2. **Plan** and show the user a short dispatch plan: a table of task → worker → model → parallel wave (1, 2, 3...) → dependencies.
   If a decision is the user's to make (scope, UX, trade-off), ask with AskUserQuestion before dispatching.
3. **Wave 1**: contracts first. If any task needs a contract that doesn't exist yet, dispatch `architect` alone and wait.
4. **Waves 2..n**: dispatch all independent tasks of a wave in ONE message (several Agent calls). Coding workers
   that may touch overlapping files get `isolation: "worktree"`. Each prompt must be self-contained:
   task ID + goal, docs/files to read, contract, acceptance criteria, required return format.
   Mark each task `[~]` in ROADMAP when dispatched.
5. **Monitor**: as each worker returns, check its result against the acceptance criteria. If it falls short, `SendMessage` the same worker
   with concrete fixes (max 2 rounds), then reassign or mark `[!]` with the reason. Merge worktree branches when done.
6. **Verify**: run the milestone's `qa-tester` task, then the `reviewer` task over the milestone diff. Route each critical/major
   finding back to its owner and re-verify.
7. **Checkpoint**: mark tasks `[x]` in ROADMAP. Report to the user:
   - what was built, and how to see it (exact commands/URLs)
   - test results (real numbers), reviewer findings and what was fixed
   - open issues / deferred items
   - then ask with AskUserQuestion: approve & commit / request changes / pause.
   Commit only on approval, with a message like `M1: Menu and back office`.
