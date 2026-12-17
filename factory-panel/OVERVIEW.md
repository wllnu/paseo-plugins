# Factory panel

Shows what a `paseo-factory` run is doing, in a workspace panel. A run takes a task, idea, or bug from interview to reviewed, committed code. The main agent interviews you, writes one or more plans, has a fresh agent critique them, builds them with commits, and then has two other agents review the result. One reviewer is blind to the task and looks for security, side effects, and performance problems. The other checks the change against the plan. The main agent triages both reviews (security first, then performance, then usability), fixes what it should, and asks you about anything that is a trade-off.

The panel shows, for the selected run:

- The stage (Interview, Plan, Plan review, Approval, Build, Review, Triage, Fix, Done) and whether the run is running, waiting on you, blocked, or done. With several plans, which plan is being built.
- Questions waiting for your decision, with the options and the agent's recommendation. You answer them in the agent's chat.
- Each plan with its "Done when" criteria ticked so far, its revision, and whether you approved it or the agent approved it itself, with the reason.
- The plan critic and the reviewers, with their profile, model, and live status. Tap one to open it.
- Each review file with its verdict, counts by severity, and how many findings were fixed, marked won't fix, or are still open. The findings themselves are in the Review panel.
- Every commit since the run started, plus a count of uncommitted changes.
- The decisions the agent made itself and the ones you made, and the run's log.

A **Factory** entry in the sidebar lists the runs in all your workspaces, grouped by workspace and newest first. Each row shows the run's status, its stage, and how many questions are waiting for you. Open a run to see the same view as the panel as a full screen, or jump to the panel in its workspace. Below the live runs, **Archived** lists finished runs for each repository, including runs whose worktree was removed. An archived run opens read-only, with its commits up to where the run ended. Reorder or hide the entry under Settings → Sidebar. The Command Center item **Open factory runs** opens the list too.

## How it works

The agent writes `.paseo/factory/<run>.json` and keeps it current. The format is in `skills/paseo-factory/references/run-format.md`. The panel polls it every couple of seconds. It also reads each plan in `.paseo/plans/` for the criteria and revision, each review in `.paseo/reviews/` for the counts, the critique in `.paseo/factory/<run>.critique.md`, and runs `git log <run base>..HEAD` and `git status` on the daemon. Several runs in one workspace show as tabs, newest first. Archived runs come from `.git/paseo/archive/` in the repository's main checkout, which the skill fills when a run ends (see `skills/paseo-factory/references/archive.md`). A run that is archived and still has its run file in a workspace shows only once, as a live run. A run file with mistakes still shows. The panel lists the problems at the top and skips only the broken entries.

## Setup

Pair it with the `paseo-factory` skill, which also needs `paseo-plan`, `paseo-implement`, and `paseo-review`, plus the `plan-panel` and `review-panel` plugins to comment on plans and read findings. The skill starts the reviewers through Paseo. One of them always uses your agent profile named **Review**. Open the panel from the workspace tab bar, the Command Center (Open factory panel), or `/factory-panel` in the composer. Open the list of all runs from **Factory** in the sidebar.

## Limits

The panel only shows a run. It does not start, stop, or steer it: talk to the main agent for that. Everything it shows comes from files the agent writes, so the stage is only as current as the agent's last update. Commits are listed from the run's base to the current `HEAD`, so commits you make yourself during a run show up too. The commit list stops at 200. An archived run's commits disappear once git deletes them, for example after the branch is deleted without merging and git collects garbage. The workspace panel shows live runs only. Archived runs are in the sidebar screen.
