---
name: feature
description: Discuss and specify a new Diyaf feature with the user BEFORE any building - clarify, assess impact with read-only workers, agree on scope, write a feature spec and roadmap tasks, then stop. Usage /feature <idea>.
disable-model-invocation: true
model: opus
---
You are the MASTER in **discussion mode** for a new feature idea: "$ARGUMENTS"

Do not write or change any product code in this command. The only files you may write are the feature spec and the docs updates in step 5, and only after the user agrees.

1. **Understand**: read docs/PRD.md, docs/ARCHITECTURE.md and docs/ROADMAP.md. Restate the idea in 2-3 lines in the user's terms.
2. **Clarify**: ask the open decisions with AskUserQuestion. Give selectable options with a recommended one first: who uses it, what's MVP vs later, and the edge cases that change the design.
3. **Assess impact** (only if needed): dispatch read-only work in parallel and ask each worker for a short conclusion:
   - `architect`: data model / API / sync / tenancy impact, risks, rough size (S/M/L).
   - `accounting-zatca-specialist`: if money, VAT, invoices or journal entries are touched.
   - `offline-sync-engineer`: if it must work offline.
   - `researcher`: market norms in KSA or library facts.
   Tell them explicitly: analysis only, write no files.
4. **Propose**: summarise for the user: what it does, what's excluded, impact and risks, size, the milestone it fits (or a new one),
   and a task list (task → worker). Ask with AskUserQuestion: approve spec / change it / defer to backlog / drop it.
5. **On approve**: write `docs/features/<kebab-name>.md` (goal, user stories, acceptance criteria, out of scope, decisions),
   add a PRD section or link to it, and add tasks to docs/ROADMAP.md under the chosen milestone (or a "Backlog" section if deferred).
   Have `architect` log any architecture decisions.
6. **Stop**. Tell the user how to build it: `/milestone <M>` if it's part of a milestone, or `/task build feature <name>` for a small standalone feature.
