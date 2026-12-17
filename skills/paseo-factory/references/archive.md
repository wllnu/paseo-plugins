# Run archive

`.paseo/` lives in the worktree, so it disappears when the worktree is removed. The archive keeps every run in the repository's shared git directory, which all worktrees of the repository use and git never tracks:

```bash
root="$(git rev-parse --path-format=absolute --git-common-dir)/paseo/archive"
```

Each run gets one folder, `<date>-<run>`, where `<date>` is the `YYYY-MM-DD` part of the run file's `createdAt`. The name never changes during a run, so archiving again overwrites the same folder.

```
<root>/<date>-<run>/
  summary.json   # what later runs read
  run.json       # the run file as it was
  critique.md    # if there was one
  plans/         # every plan in the run file's plans
  reviews/       # every review file the plans list
```

Next to the run folders, `plans/` and `reviews/` hold the plans and reviews made outside a factory run. `paseo-plan`, `paseo-implement` and `paseo-review` copy them there. The factory panel lists the run folders under **Archived** in its sidebar screen.

The archive is lost if the main checkout is deleted or the repository is cloned again.

## Archiving

Archive when the run ends: `done`, `blocked`, or `stopped`. A resumed run archives again when it ends.

```bash
dir="$root/<date>-<run>"
mkdir -p "$dir/plans" "$dir/reviews"
cp .paseo/factory/<run>.json "$dir/run.json"
cp .paseo/factory/<run>.critique.md "$dir/critique.md"   # skip if missing
cp .paseo/plans/<plan file> "$dir/plans/"                 # each plan
cp .paseo/reviews/<review file> "$dir/reviews/"           # each review
```

Then write `summary.json` and validate it with `node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$dir/summary.json"`.

| Field | Type | Notes |
| --- | --- | --- |
| `version` | `1` | |
| `run`, `title`, `request` | string | From the run file |
| `status` | `done` \| `blocked` \| `stopped` | |
| `branch` | string \| null | |
| `worktree` | string | `git rev-parse --show-toplevel` |
| `base`, `head` | full SHA | Run base and `HEAD` at archive time |
| `createdAt`, `archivedAt` | ISO 8601 | |
| `plans` | array | `{ file, title, status, outcome }`. `outcome` is one line on what it delivered or why it stopped |
| `commits` | array | `{ sha, subject }` from `git log --reverse --format='%H %s' <base>..HEAD` |
| `files` | string[] | `git diff --name-only <base>..HEAD` |
| `decisions` | array | `{ text, reason }` for each call you made yourself |
| `userDecisions` | array | `{ question, answer }` for each answered escalation, plus product decisions from the interview |
| `wontFix` | array | `{ id, title, reason }` for each finding marked won't fix |
| `followUps` | string[] | Out-of-scope things noticed |

Write `decisions`, `userDecisions` and `outcome` so they make sense to someone who never saw the run: name the thing decided, not just a finding id. They are why the archive exists.

## Reading past runs

At the start of a run, before the first interview round:

```bash
ls "$root" 2>/dev/null
grep -il -e '<word>' -e '<path>' "$root"/*/summary.json "$root"/plans/*.html "$root"/reviews/*.json 2>/dev/null
```

Search for the main nouns of the request and the paths it will likely touch (`files`). Read the summaries of the few most relevant runs, newest first, and any standalone plan or review that matches. Open a run's plans or reviews only when its summary is not enough.

Use them to:

- Skip interview questions an earlier run already settled, and say which run settled them.
- Ask before going against an earlier `userDecisions` entry. Never overrule it silently.
- Pick up `followUps` and `wontFix` items that belong to this request.

Mention the runs, plans and reviews you used in the first interview round, one line each. Do not give past runs to the plan critic or the reviewers.
