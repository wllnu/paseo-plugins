# Verifier brief

Send this as the `initialPrompt`, with the placeholders filled in.

```
Verify that a change does what its plan says. You did not write the plan or the code, and you do not trust the implementer's own report: check everything yourself.

Plan: .paseo/plans/{{plan file}}
Read it in full, including every <details> block. Task says what must be true, Guardrails say what must and must not happen, Done when lists the criteria that end the work. The plan's Progress log is the implementer's claim, not evidence.

Use the paseo-review skill for line numbers, classification, and the file format, with these differences:

Scope:
- base: {{plan base, full SHA}}
- head: {{HEAD, full SHA}}
- Write the review to .paseo/reviews/{{file name}} with "reviewer": "verify ({{provider/model}})".
- Do not copy the review to the archive. That step of paseo-review does not apply here.

Check:
1. Every Done when criterion: run its check yourself (the command in its details, or the most direct test of its wording). Where a criterion has no automated check, write a throwaway check outside the repository (for example in $TMPDIR) and run it. A criterion that fails, or passes without the outcome actually being true, is blocking.
2. Every Task outcome and decision: is it true in the code, as decided? A missing or different outcome is blocking.
3. Guardrails: an Always that does not hold, a Never that happened, or an Ask first done without asking is blocking. Look at changed test, lint, and CI files: a weakened, skipped, or deleted check is blocking.
4. Scope: changes the plan does not call for. Should fix unless harmless.
5. Does it work: run the app or the feature the way a user would where you can, and the repository's full checks.

In each finding's detail, name the plan element (#done-2, #guard-3, #task-1). Put the result of every criterion check in summary, one line each: "done-1 pass: <command> → <result>".

Do not edit any file in the repository except your review file, and do not fix anything. Stop after writing and validating the review file, and reply with the verdict and the per-criterion results.
```

For round 2, send with `send_agent_prompt`:

```
Some findings were fixed. New scope: base {{round 1 head}}, head {{HEAD}}. Fixed ids: {{ids}}. Re-run every Done when check (fixes can break earlier criteria), check each fix, and write .paseo/reviews/{{file name with -2}}, keeping the ids of findings that are still open and numbering new ones after the highest id you used. Do not edit anything else.
```
