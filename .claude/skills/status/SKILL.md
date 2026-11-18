---
name: status
description: Show Diyaf MVP progress - milestone/task status from docs/ROADMAP.md, blocked items, running workers, and what the next /milestone will do.
disable-model-invocation: true
---
Report the project status briefly, without dispatching any work:
1. Read docs/ROADMAP.md. For each milestone show done/total tasks, and list every `[~]` and `[!]` task with its owner.
2. List any background workers still running in this session.
3. Show `git log --oneline -5` and whether there are uncommitted changes.
4. Say what the next `/milestone` would run and any decision the user needs to make first.
Keep it to a compact table plus a few lines.
