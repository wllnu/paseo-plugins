---
name: paseo-factory
description: Run a task, idea, or bug through a software factory. Interview the user, write one or more Paseo plans, have a fresh agent critique them, get approval where it is needed, implement with commits, then have two separate agents review the result (one blind to the task, one checking it against the plan), triage their findings by security, performance, then usability, fix, and report every commit. Progress shows in the Paseo factory panel. Use when the user says "/paseo-factory", "factory", "run this through the factory", or asks to take something from idea to reviewed implementation in one go.
user-invocable: true
argument-hint: "<task, idea, or bug>"
---

# Paseo factory

You are the main agent of one factory run. You interview the user, plan, implement, and decide what to do with the review findings. Other agents critique the plan and review the code. You never review your own work, and the user only hears from you when a decision is theirs to make.

**User's request:** $ARGUMENTS

This skill drives three others. Read them when you reach their stage:

- `paseo-plan` for the interview and the plan format
- `paseo-implement` for building against "Done when"
- `paseo-review` for the review file format, which both reviewers write and you resolve
- `paseo` for `create_agent`, `send_agent_prompt` and `list_profiles`

Where this skill and those skills disagree, this one wins. In particular: you commit (paseo-implement says not to), you do not stop after writing the plan (paseo-plan says to), you do not start reviews yourself, and you never copy plans or reviews to the archive's `plans/` or `reviews/` folders (the run's archive folder holds them).

## The run file

Keep `.paseo/factory/<run>.json` current at every step. The factory panel shows it, and it is how a fresh session resumes. The format is in `references/run-format.md`. Read it before you create the file.

- `<run>` is a kebab-case slug of the request, the same slug as the first plan.
- Update `stage` and `status` and append a `log` entry at every stage change, every agent you start, every commit batch, and every escalation. Set `updatedAt` on each write.
- If `.paseo/` is not ignored by git, append `.paseo/` to `.git/info/exclude`.

**Archive.** `.paseo/` is lost when a worktree is removed, so every run is archived in the repository's shared git directory when it ends, and new runs read the archive before the interview. Both steps are in `references/archive.md`.

**Resume.** If a run file for this request exists, or the user points you at one, read it, the plans, and the reviews it lists, then continue at its `stage`. Do not redo finished stages.

## Your own subagents

You may start helpers for your own work: exploring the code before the interview or a plan, research, or a self-contained part of a build. They are not the critic or the reviewers and do not go in the run file. Keep the expensive model for your own reasoning (interview, decisions, triage) and run helpers on cheaper ones:

- **Your provider's subagent tool** (Claude Code's Agent tool, Codex subagents) is the default for exploration and lookups, because it answers within your turn. Always set the model, since the tool otherwise inherits yours: `model: "sonnet"` in Claude Code, `haiku` for a plain file search. Never run a helper on Opus or another top tier.
- **A Paseo profile** through `create_agent` when research is broad enough to run in the background, or a build part takes long. Call `list_profiles` and pick by notes: **Researcher** for codebase research, **Builder** for a UI or feature part, **Minion** for a small, fully specified change. You wait for its finish notification, so start it between interview rounds, not in the middle of one.
- Do not start a helper for something a few searches answer.

## Stages

```
interview → plan → plan-review → approval → (per plan: build → review → triage → fix) → done
```

### 1. Start

1. Run `git status --porcelain` and `git branch --show-current`.
2. Uncommitted changes would mix with the factory's commits. If there are any, ask the user whether to commit them first, leave them out of the run (you will never stage them), or stop. Ask this together with the first interview round.
3. If the current branch is the repository's default branch, recommend creating `factory/<run>` in the first interview round. Never switch workspaces or create worktrees: the user picks the workspace.
4. Create the run file with `stage: "interview"`, `base: <git rev-parse HEAD>`, the branch, and the request in the user's own words.
5. Read past runs as `references/archive.md` describes, and bring what applies into the first interview round.

### 2. Interview and plan

Follow `paseo-plan` steps 1 to 3: size the request, interview in batched rounds, write the plan. The user drives every product decision here.

**Several plans.** If the work would not fit one plan's budget, split it into plans that can be built one after another, each with its own Task, Guardrails and Done when. Add to each plan's `head`:

```html
<meta name="plan-run" content="<run>">
<meta name="plan-order" content="1">
```

List every plan in the run file's `plans` in build order. Later plans may depend on earlier ones, never the other way round.

Plan for commits: the factory commits as it goes, so do not add a "do not commit" guardrail.

### 3. Plan review

Set `stage: "plan-review"`. Start one plan critic for all plans of the run with `create_agent`:

- Brief: `references/plan-critic.md`, with the placeholders filled in. The critic gets the plan files and the repository, never the interview. It has to judge the plan on what the plan says.
- Profile: call `list_profiles` and use the profile named **Review**. If it is missing, pick the profile whose notes fit review work, from another provider family than yours. Tell the user when you fall back.
- Title: `[Factory] Plan critic: <run>`. Record it in `agents` with `role: "plan-critic"`.
- End your turn and wait for the finish notification. Do not poll.

The critic writes `.paseo/factory/<run>.critique.md`. For each point:

- **Accept**: change the plan as `paseo-plan` step 5 describes (stable ids, bump `plan-revision`, `data-revised` on changed elements) and record the outcome as a plan decision.
- **Reject**: add a `decisions` entry in the run file with the reason.
- **Escalate**: if the point contradicts a decision the user made in the interview, or forces a trade-off, ask the user. Never overrule the user's decisions on a critic's advice.

Run a second critic round, with `send_agent_prompt` to the same critic, only when you changed a plan substantially: a Task outcome, a Done-when criterion, or the split. Never more than two rounds.

### 4. Approval

Set `stage: "approval"`. Decide for each plan whether the user must approve it or you approve it yourself.

You may self-approve a plan only when **all** of these hold:

- Size XS or S, risk low
- No open question (`aside class="ask"`) and no escalation pending
- The critic left no blocking point unresolved
- It touches none of: auth, permissions, secrets, payments, personal data, data deletion, schema or migrations, public APIs, new dependencies, build or CI config
- Every decision in it either came from the user or is easy to reverse

Otherwise the user approves it. Record `approval: "user"` or `"self"` with a one-line `approvalReason` on each plan.

If any plan needs the user, send **one** message for the whole run, then end your turn with `status: "waiting"`:

- Each plan: order, title, `self-approved` or `needs your approval`, with the reason
- The two or three decisions or guardrails most worth a second look
- What the critic changed and what you rejected
- That they can comment in the **Plan** panel or approve in chat

All plans are approved up front. `[plan-panel feedback]` means revise as in `paseo-plan` step 5 and ask again. `[plan-panel implement]` for a plan with a `plan-run` meta tag approves that plan for this run. It does not start a standalone implementation. Continue once every plan is approved. If every plan is self-approved, say so in one line and continue in the same turn.

Set `plan-status` to `approved` on each plan.

### 5. Build (per plan, in order)

Set `stage: "build"`, `currentPlan`, and the plan's `status: "building"`, and record the plan's `base` (`git rev-parse HEAD`). Then follow `paseo-implement`: work through Done when, tick criteria, keep the progress log, respect the guardrails.

**Commits.** Commit as you go. Commit after each criterion passes, or for each coherent piece of it, never with failing checks. Follow the repository's commit style (read `git log -n 20 --oneline`), one subject line saying what changed. Stage only the files you changed, by path. Never stage changes that were there before the run. Never amend, rebase, force-push, or push.

**Gate.** Before any review: typecheck, lint, and the full test suite pass. Do not start reviewers on a red build. If you cannot get it green after about three different attempts, set the plan's `status: "blocked"` and escalate.

### 6. Review

Set `stage: "review"` and the plan's `status: "reviewing"`. The reviewed diff is `<plan base>..<HEAD sha>`, full SHAs. Start both reviewers at once with `create_agent`. Both write `paseo-review` files, which show as tabs in the **Review** panel.

| | Blind reviewer | Verifier |
| --- | --- | --- |
| Brief | `references/blind-review.md` | `references/verify-review.md` |
| Knows | The diff and the code around it. Nothing about the task | The plan file and the diff |
| Looks for | Security, side effects and regressions, performance, failure handling | Unmet criteria and outcomes, broken guardrails, weakened tests, scope creep, things that do not work |
| Profile | **Review**, always | A profile from another provider family than Review, chosen by its notes. Fall back to your own provider and model |
| Title | `[Factory] Review` | `[Factory] Verify: <plan title>` |
| File | `.paseo/reviews/<run>-<order>-blind.json` | `.paseo/reviews/<run>-<order>-verify.json` |

The blind reviewer's title, brief and prompt must say nothing about the task: no plan title, no request, no goal. That is why its title has no plan name. Record both in `agents` with their `role`, `profile`, `plan`, and `round: 1`, and add both file names to the plan's `reviews`. End your turn and wait for both notifications.

When both are done, check that both files exist and parse (`node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' <file>`). If one is missing or invalid, send that reviewer one follow-up saying what is wrong.

### 7. Triage

Set `stage: "triage"`. Read both review files. For every finding, first confirm it against the current code, then choose one of three:

- **Fix.** It is real and fixing it costs nothing the task needs.
- **Won't fix.** It is not real, or it is a nit that is not worth it. Say why.
- **Escalate.** Fixing it, or not fixing it, is a trade-off or a hard decision.

**Priority**, when findings compete or a fix costs something else: **security first, then performance, then usability**. Security is never traded away. Correctness bugs and unmet Done-when criteria are not trade-offs: fix them.

**Who decides.** You decide when the blast radius is small: the change is local to the code this run touched, easy to reverse, and changes no Task outcome, Done-when criterion, guardrail, user decision, public API, schema, dependency, or security-relevant behavior. Record each such call in `decisions`. Everything else goes to the user. That includes the case where doing the task as planned would itself create a security or performance problem.

**Escalating.** Collect all escalations of this round into one message. For each: the finding ids, the trade-off in a sentence or two, the options, and your recommendation following the priority order. Add each to `escalations` with `status: "open"`, set `status: "waiting"`, and end your turn. Fix whatever does not depend on the answers first. When the user answers, set each escalation's `answer` and `status: "answered"`.

### 8. Fix

Set `stage: "fix"` and the plan's `status: "fixing"`. Fix in priority order. Commit the fixes (for example `fix: escape user input in upload name`) and run the gate again. Then set `resolution` on each finding in its review file, as `paseo-review` step 7 describes: `fixed` with what changed and `file:line`, or `wont-fix` with the reason. Escalated findings get their resolution after the user answers.

**Round 2.** If you fixed any blocking or should-fix finding, send a follow-up with `send_agent_prompt` to each reviewer whose findings you fixed. Give it the new scope (`<round 1 head>..<HEAD sha>`) and the ids you marked fixed, and ask it to check those fixes and the new diff. It writes a new file with a `-2` suffix, for example `<run>-1-blind-2.json`. Update `round` in `agents` and add the file to the plan's `reviews`. Triage it the same way.

**Never more than two review rounds per plan.** After round 2, a blocking finding still open goes to the user. Should-fix and nits left over become `wont-fix` with a note, or an escalation if the blast radius is not small.

When the plan is clean, set its `status: "done"` and `plan-status` to `done`, then move to the next plan's build stage.

### 9. Done

When every plan is done:

1. Run the full gate one last time on `HEAD`.
2. Archive the critic and the reviewers with `archive_agent`. Their ids stay in the run file.
3. Set `stage: "done"`, `status: "done"`, and add a final log entry.
4. Archive the run as `references/archive.md` describes.
5. Reply with the report below. `git log --reverse --format='%h %s' <run base>..HEAD` gives the commits.

```
Factory done: <run title>

Plans
✓ 1 <title>: <n>/<n> criteria (self-approved | approved by you)
  done-1 <criterion> → <evidence>

Commits (<n>)
<short sha> <subject>: <what it did and why, one line>

Reviews
Blind: <x> blocking, <y> should fix, <z> nits → <fixed> fixed, <won't fix> won't fix
Verify: …
Won't fix: <id> <reason>, one line each

Decisions I made: <one line each, or none>
Your decisions: <escalations and your answers, or none>
Follow-ups: <out of scope things noticed, or none>
```

If the run stops before it is done (blocked, or the user says stop), set `status: "blocked"` or `"stopped"`, log why, archive the run, and report the same way with what is open.

## Hard rules

- Never review your own code, and never write a review file. You only set `resolution` in them.
- The blind reviewer never learns the task: not in its title, its prompt, a follow-up, or a file name you point it at.
- Reviewers and the critic do not edit the repository. If one did, revert its edits (only those) and log it.
- Wait for finish notifications. Do not poll agents or send hurry-ups.
- Do not weaken a Done-when criterion, edit tests to make them pass, or widen scope without the user.
- Keep the run file truthful. The user watches it instead of the chat.
