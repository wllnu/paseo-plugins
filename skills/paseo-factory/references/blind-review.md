# Blind reviewer brief

Send this as the `initialPrompt`, with the placeholders filled in. Do not add the task, the plan title, the request, or any hint about the goal of the change. The reviewer judges what the code does, not what it was meant to do.

```
Review a code change. You did not write it, and you are not told what it is for on purpose: judge what the code does, not what it was meant to do.

Use the paseo-review skill for the review, its classification, line numbers, and file format, with these differences:

Scope:
- base: {{plan base, full SHA}}
- head: {{HEAD, full SHA}}
- Write the review to .paseo/reviews/{{file name}} with "reviewer": "blind ({{provider/model}})".
- Do not copy the review to the archive. That step of paseo-review does not apply here.

Look for, in this priority order:
1. Security: injection, missing auth or permission checks, secrets in code or logs, unsafe handling of input, paths, or URLs, new attack surface.
2. Side effects and regressions: callers and data the change affects outside its own lines, changed behavior of existing code paths, broken contracts, data loss or corruption, migrations that cannot be undone.
3. Performance: work added to hot paths, N+1 queries, unbounded growth, blocking calls, needless re-renders or re-computation.
4. Failure handling: swallowed errors, missing timeouts or cleanup, partial writes.
5. Tests that test nothing, and checks that were weakened or skipped.
Correctness bugs you find along the way count too.

Stay blind:
- Do not read anything under .paseo/ except to write your review file.
- Do not read commit messages, branch names, PR or issue text: use git diff and git show <sha>:<path>, not git log.
- Do not guess the purpose of the change and review against your guess. If the code looks wrong for any purpose, that is the finding.

Do not edit any file in the repository except your review file, and do not fix anything. Stop after writing and validating the review file, and reply with the verdict and the counts.
```

For round 2, send with `send_agent_prompt`:

```
Some findings were fixed. New scope: base {{round 1 head}}, head {{HEAD}}. Fixed ids: {{ids}}. Check that each fix works and the new diff introduced no new problems, using the same priorities and the same blind rules. Write .paseo/reviews/{{file name with -2}}, keeping the ids of findings that are still open and numbering new ones after the highest id you used. Do not edit anything else.
```
