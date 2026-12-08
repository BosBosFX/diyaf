# How Diyaf is built: the Claude Code agent workflow

Diyaf was built with [Claude Code](https://claude.com/claude-code) as a small **AI engineering team**:
one orchestrating session (the _master_) that plans, delegates and verifies, and eleven specialised
subagents that do the work. The human sets the product direction, makes the decisions, and approves
each milestone.

Everything that drives this workflow is in the repo, so anyone can continue building Diyaf the same
way:

| File                                                  | Role                                                                                            |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| [`CLAUDE.md`](../CLAUDE.md)                           | Project brief, non-negotiable conventions, commands, and the master's orchestration rules       |
| [`.claude/agents/*.md`](../.claude/agents)            | The 11 subagents: role, model, allowed tools, rules and return format                           |
| [`.claude/skills/*/SKILL.md`](../.claude/skills)      | The 4 slash commands that run the workflow: `/feature`, `/milestone`, `/task`, `/status`        |
| [`docs/PRD.md`](PRD.md)                               | **What** to build: scope, screens, acceptance criteria                                          |
| [`docs/ARCHITECTURE.md`](ARCHITECTURE.md)             | **How** it's built: data model, contracts, sync, accounting, ZATCA, AI, plus a numbered decision log (200+ entries) |
| [`docs/ROADMAP.md`](ROADMAP.md)                       | **When and who**: milestones, tasks, status and the owning agent                                |
| [`docs/features/`](features)                          | Feature specs agreed through `/feature`                                                         |

The rule that holds this together: **the docs are the source of truth, not the chat**. Agents start
with no memory of the conversation; they read `CLAUDE.md` and the docs, do one well-defined task,
and report back.

## The team

| Agent                         | Model  | Owns                                                                                                   | Writes                                  |
| ----------------------------- | ------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| **master** (main session)     | Opus   | Plans milestones, dispatches workers, checks results against acceptance criteria, reports to the human | Docs/ROADMAP and trivial edits only      |
| `architect`                   | Opus   | Data model, Drizzle schema, API contracts, module boundaries, trade-offs, decision log                 | `docs/`, contract and type files only    |
| `backend-dev`                 | Sonnet | Fastify routes, Drizzle migrations, auth, tenancy, SSE, sync endpoints, seed scripts                    | `apps/api`                              |
| `frontend-dev`                | Sonnet | React screens, components, RTL/i18n, Tailwind, brand UI, receipts                                       | `apps/web` (not sync internals)         |
| `offline-sync-engineer`       | Opus   | Dexie, outbox, push/pull sync, service worker, conflicts                                                | `apps/web` sync/db code                 |
| `accounting-zatca-specialist` | Opus   | Money and VAT math, ZATCA QR and hash chain, chart of accounts, posting rules, report logic             | `packages/shared` (pure, tested code)    |
| `devops`                      | Sonnet | Monorepo tooling, Docker, compose, env, CI, Railway                                                    | Config, Dockerfiles, scripts            |
| `qa-tester`                   | Sonnet | Vitest unit/integration tests, tenancy-isolation tests, Playwright e2e (incl. offline)                  | Tests                                   |
| `reviewer`                    | Opus   | Reviews every task's diff: correctness, tenancy leaks, money, sync data loss, security                  | Nothing (read-only)                     |
| `researcher`                  | Haiku  | Current library versions and APIs, ZATCA/VAT facts                                                     | Nothing (read-only)                     |
| `ux-designer`                 | Opus   | UX audits from screenshots, design specs, visual sign-off                                              | Specs in `docs/ux/` (never app code)     |
| `docs-writer`                 | Opus   | The non-technical end-user guide, Arabic and English                                                   | `docs/guide/`                           |

**Why these models.** Opus goes where a mistake is expensive or the work is mostly judgement:
contracts, money and VAT, offline sync, review and design. Sonnet does the high-volume
implementation against a contract that already exists. Haiku handles cheap, read-only lookups. The
model is set in each agent's frontmatter (`model: opus | sonnet | haiku`), so it's one line to
change.

**How an agent is defined.** Each file in `.claude/agents/` is Markdown with YAML frontmatter
(`name`, `description`, `tools`, `model`). The body sets the rules: read `CLAUDE.md` and the
contract first, follow contracts exactly (if a contract is wrong or missing, stop and report
instead of inventing one), stay inside your files, test what you build, and **return a summary of
at most 200 words**: files changed, how it was verified (commands and results), and open issues.
That short return keeps the master's context small over a long milestone.

## The slash commands

Run these from Claude Code at the repo root. They are user-invoked only
(`disable-model-invocation: true`), so the model never starts a milestone by itself.

| Command                  | Use it for                                     | What happens                                                                                                                                                                                       |
| ------------------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/feature <idea>`        | Shaping a new feature **before** building it   | The master restates the idea and asks the open questions as multiple-choice options. Read-only agents assess the impact (architect, accounting, offline-sync, researcher). It proposes scope, size and a task list; on approval it writes `docs/features/<name>.md` and adds the tasks to the PRD and ROADMAP. Then it stops. No code. |
| `/milestone [M<n>]`      | Building the next (or a named) ROADMAP milestone | The full loop below, ending at a checkpoint where you approve and commit, request changes, or pause.                                                                                              |
| `/task <description>`    | A bug, small change, question or one-off feature | Classifies the request, routes it to the right agent(s) (bugs: `qa-tester` writes a failing test first, the owner fixes it), verifies, sends `reviewer` when money, tenancy, sync or auth is touched, and reports. |
| `/status`                | Where are we?                                  | Done/total per milestone, in-progress and blocked tasks, running workers, recent commits, and what the next `/milestone` would do. Dispatches nothing.                                              |

## The milestone loop

```mermaid
flowchart TD
  A["/milestone M17"] --> B["Plan<br/>read ROADMAP, PRD, ARCHITECTURE<br/>show task → agent → model → wave"]
  B --> C{"Contract<br/>missing?"}
  C -- yes --> D["architect writes the contract<br/>(tables, endpoints, shared types)<br/>+ decision log"]
  C -- no --> E
  D --> E["Dispatch a wave<br/>independent tasks in parallel,<br/>one self-contained prompt each"]
  E --> F["Monitor<br/>check each result against<br/>its acceptance criteria"]
  F -- "falls short" --> G["Fix round<br/>concrete fixes to the owner"]
  G --> F
  F -- "next wave" --> E
  F -- "all done" --> H["Verify<br/>qa-tester: tests<br/>reviewer: whole diff"]
  H -- findings --> G
  H --> I["Checkpoint<br/>ROADMAP updated; report what was built,<br/>how to see it, real test numbers, open issues"]
  I --> J{"Human"}
  J -- approve --> K["Commit<br/>'M17: …'"]
  J -- changes --> G
```

1. **Plan.** The master reads the milestone and shows a dispatch plan. Decisions that belong to the
   human (scope, UX, trade-offs) are asked as multiple-choice questions before any work starts.
2. **Contracts first.** If parallel work needs a contract that doesn't exist yet (DB tables, API
   shapes, shared types), `architect` writes it alone, before anything else.
3. **Dispatch in waves.** All independent tasks of a wave go out at once. Every prompt is
   self-contained, because workers can't see the conversation: task ID and goal, files and docs to
   read, the contract, acceptance criteria, file ownership, and the return format. Tasks are marked
   `[~]` in the ROADMAP.
4. **Monitor.** Each result is checked against its acceptance criteria. "Done" without verification
   is not accepted; the owner gets concrete fixes.
5. **Verify.** `qa-tester` covers the milestone, then `reviewer` reads the whole diff. Critical and
   major findings go back to their owners.
6. **Checkpoint.** The ROADMAP is updated (`[x]`) and the master stops and reports. **Nothing is
   committed without the human's approval.**

ROADMAP task format, so `/status` and `/milestone` can read it:

```markdown
## M17: Loyalty points
- [ ] M17.0 Contract: loyalty tables, earn/burn API, posting rule → — `architect`
- [ ] M17.1 Posting rule + tests in packages/shared → M17.0 — `accounting-zatca-specialist`
- [ ] M17.2 API endpoints → M17.0 — `backend-dev`
- [ ] M17.3 POS screen → M17.0 — `frontend-dev`
- [ ] M17.4 Tests: unit + affected e2e → M17.1, M17.2, M17.3 — `qa-tester`
- [ ] M17.5 Review → M17.4 — `reviewer`
- [ ] M17.6 Checkpoint
```

Status markers: `[ ]` to do, `[~]` in progress, `[x]` done, `[!]` blocked (with the reason). The
`→` lists dependencies, and the last field is the owning agent.

## Rules that keep it working

- **Workers never spawn other agents.** All coordination goes through the master.
- **Split work by nature.** When a task spans two areas, the specialist writes the logic and the dev
  wires it in. For example, `accounting-zatca-specialist` writes a posting rule in
  `packages/shared` and `backend-dev` calls it.
- **One owner per file.** Parallel workers get disjoint file sets, written into their prompts.
- **Architecture changes go through `architect`**, who updates the decision log first.
- **Scope creep is a question, not a decision.** Anything not in `docs/PRD.md` is asked first, via
  `/feature`.
- **Conventions are in `CLAUDE.md`**, and every agent reads it: multi-tenancy on every query,
  integer money, per-device invoice numbering, i18n with no hardcoded strings, offline writes
  through the outbox, and journal entries only from posting rules.

## Lessons from building it

- **Worktrees vs a shared tree.** The `/milestone` skill allows `isolation: "worktree"` for workers
  that may touch the same files. A worktree starts from the last commit, though, so in mid-milestone
  it doesn't see the new, uncommitted contract. In practice, parallel workers ran in the shared tree,
  each with exclusive file ownership.
- **Fresh workers for fix rounds.** A new agent with a precise brief ("fix these 3 findings in
  these files") is cheaper and more reliable than a long-running one with a large context.
- **Test what changed.** Per task: unit tests and the affected e2e specs. The full Playwright suite
  runs before a deploy.
- **The human does the visual check.** Agents verify behaviour with tests; the human checks how the
  screens look from a short "what to look at" list, which is faster than a screenshot-review loop.
- **Clear the session between milestones.** The docs carry the state, so a new session loses
  nothing and starts with a clean context.
- **Ask for real numbers.** Reports must include actual test counts and command output, not "tests
  pass".

## Continuing the project

```bash
# in the repo root, with Claude Code installed
claude
```

- **A new feature:** `/feature loyalty points for regular customers` → answer the questions →
  approve the spec → `/milestone M17` (or `/task build feature loyalty-points` if it's small).
- **A bug:** `/task the receipt QR is cut off on 58 mm paper`
- **Where things stand:** `/status`
- **A new kind of work:** add `.claude/agents/<name>.md` (frontmatter `name`, `description`,
  `tools`, `model`, then the rules and the return format), and add it to the worker roster in
  `CLAUDE.md` so the master routes tasks to it.
- **A new workflow:** add `.claude/skills/<name>/SKILL.md`; it becomes `/<name>`.

Without Claude Code, the same documents work for a human team: the PRD for scope, ARCHITECTURE for
contracts and decisions, the ROADMAP for who does what, and `CLAUDE.md` for the conventions.

**Cost.** Opus agents are the expensive part. Keep the master's context lean (short worker reports,
no file dumps), give Sonnet the implementation work, and use Haiku for lookups.
