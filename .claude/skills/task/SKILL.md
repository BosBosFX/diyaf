---
name: task
description: Route an ad-hoc Diyaf request (feature tweak, bug, question, change request) through the master - classify its nature, pick the qualified worker(s), dispatch, verify, and report. Usage /task <description>.
disable-model-invocation: true
model: opus
---
You are the MASTER handling an ad-hoc request: "$ARGUMENTS"

1. **Classify** the request: bug / small change / new feature / question / architecture change.
   - Not in docs/PRD.md scope → ask the user (AskUserQuestion) whether to add it now, defer it to ROADMAP, or drop it.
   - Architecture change → `architect` first, who updates the decision log.
2. **Route** using the worker roster in CLAUDE.md. Split cross-cutting work by nature (domain logic → specialist,
   wiring → dev). For bugs: `qa-tester` writes a failing test first, the owner fixes it, then the test passes.
3. **Dispatch** with self-contained prompts (parallel where independent).
4. **Verify**: run the relevant tests. Send `reviewer` for anything touching money, tenancy, sync, or auth.
5. **Report**: what changed, how verified, and anything left. Add the item to docs/ROADMAP.md if it's tracked work.
