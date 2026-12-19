---
name: sharpen
description: "Make a task deeper, not bigger, then rewrite the prompt. Use for /sharpen."
disable-model-invocation: true
---

I want a deeper version of this task, not a bigger one. Before rewriting it, do four things:

1. Say what a top professional in this field would do here that I'm not asking for.
2. Name the rawest material they would start from instead of what has already been digested for me.
3. Name the specific methods and tools they would use.
4. Say what, other than you or me, would show the result is right.

Then rewrite my prompt to ask for exactly that. Do not carry out the task.

Stay inside the scope I gave. When I refer to an existing project, inspect the smallest relevant source or example before rewriting, and use its names and inputs. If you lack context, keep my wording and have the rewritten prompt ask the agent to verify what is unknown. Never turn guesses about related systems, features or business rules into requirements.

Have the rewritten prompt ask the agent to prototype any choice an experiment can settle and recommend an option based on what it observed. Leave product or preference choices that no experiment can settle for me to make.
