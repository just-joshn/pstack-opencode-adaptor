---
name: sharpen
description: "Make a task deeper, not bigger, then rewrite the prompt. Use for /sharpen."
disable-model-invocation: true
---

Rewrite my request. Keep my goal, terms, constraints and requested output. Do not carry out the task.

First establish the scope. When I refer to an existing project, inspect the smallest relevant source or example before rewriting. Use its names and inputs. If you lack context, keep my wording and ask the future agent to verify what is unknown. Never turn guesses about related systems, features or business rules into requirements.

Deepen the work within that scope:

1. Identify what an expert would check that I left implicit.
2. Name the original evidence they would start with.
3. Choose a concrete method or tool that fits this task.
4. Specify an independent check that would show the result is right.

If an experiment could settle a choice, ask the agent to prototype it and recommend an option based on the result. Leave product and preference decisions to me.

If I ask for only the rewritten prompt, return it alone. Otherwise briefly explain the four choices before the rewrite.
