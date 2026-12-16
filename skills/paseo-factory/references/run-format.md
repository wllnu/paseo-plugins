# Run file format

The factory panel reads `.paseo/factory/*.json` in the workspace and polls for changes. Write the whole file each time (read it, change it, write it back). Files ending in `.critique.md` sit next to it and are not run files.

The panel validates the file and lists problems at the top instead of hiding the run, but a run file with a broken top level shows nothing else. Validate after writing:

```bash
node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' .paseo/factory/<run>.json
```

## Top level

| Field | Type | Notes |
| --- | --- | --- |
| `version` | `1` | |
| `title` | string | Short title of the run, shown in the panel |
| `request` | string | The user's request in their own words |
| `createdAt`, `updatedAt` | ISO 8601 | Set `updatedAt` on every write |
| `stage` | see below | Where the run is |
| `status` | `running` \| `waiting` \| `blocked` \| `stopped` \| `done` | `waiting` means waiting on the user |
| `base` | full SHA | `HEAD` when the run started. The panel lists commits from here |
| `branch` | string \| null | Branch the run commits to |
| `currentPlan` | string \| null | File name of the plan being built |
| `critique` | string \| null | `.paseo/factory/<run>.critique.md` once written |
| `plans` | array | In build order, below |
| `agents` | array | Every helper agent started, below |
| `decisions` | array | Calls you made yourself, below |
| `escalations` | array | Questions for the user, below |
| `log` | array | Append-only checkpoints, below |

`stage` is one of `interview`, `plan`, `plan-review`, `approval`, `build`, `review`, `triage`, `fix`, `done`. Build to fix repeat for each plan, and `currentPlan` says which.

## `plans[]`

| Field | Type | Notes |
| --- | --- | --- |
| `file` | string | Name inside `.paseo/plans/`, e.g. `upload-notify.html` |
| `order` | integer | 1, 2, … |
| `approval` | `user` \| `self` \| null | null until decided |
| `approvalReason` | string \| null | One line |
| `status` | `pending` \| `building` \| `reviewing` \| `fixing` \| `done` \| `blocked` | |
| `base` | full SHA \| null | `HEAD` when its build started |
| `reviews` | string[] | Review file names inside `.paseo/reviews/`, oldest first |

## `agents[]`

| Field | Type | Notes |
| --- | --- | --- |
| `role` | `plan-critic` \| `blind-reviewer` \| `verifier` | |
| `agentId` | string | From `create_agent` |
| `profile` | string \| null | Profile name, e.g. `Review` |
| `plan` | string \| null | Plan file it reviewed; null for the critic |
| `round` | integer | 1 or 2 |

## `decisions[]`, `escalations[]`, `log[]`

| Array | Fields |
| --- | --- |
| `decisions` | `at`, `text` (what you decided), `reason` (why it was yours to decide), `ref` (finding id or plan element, optional) |
| `escalations` | `id` (`E1`, `E2`, …), `at`, `question`, `options` (string[]), `recommendation`, `status` (`open` \| `answered`), `answer` (null until answered), `ref` (optional) |
| `log` | `at`, `text`, `tone` (`ok` \| `warn` \| `ask` \| `risk`, optional) |

Log checkpoints, not activity: a stage change, an agent started or finished, a commit batch, a gate result, an escalation. Each `text` is one short fragment.

## Example

```json
{
  "version": 1,
  "title": "Upload notifications",
  "request": "users should get notified when their upload finishes",
  "createdAt": "2026-12-15T10:00:00Z",
  "updatedAt": "2026-12-15T11:42:00Z",
  "stage": "triage",
  "status": "waiting",
  "base": "3f9c2a1e8b7d6c5f4a3b2c1d0e9f8a7b6c5d4e3f",
  "branch": "factory/upload-notifications",
  "currentPlan": "upload-notifications.html",
  "critique": ".paseo/factory/upload-notifications.critique.md",
  "plans": [
    {
      "file": "upload-notifications.html",
      "order": 1,
      "approval": "user",
      "approvalReason": "Adds a table and a queue consumer",
      "status": "reviewing",
      "base": "3f9c2a1e8b7d6c5f4a3b2c1d0e9f8a7b6c5d4e3f",
      "reviews": ["upload-notifications-1-blind.json", "upload-notifications-1-verify.json"]
    }
  ],
  "agents": [
    { "role": "plan-critic", "agentId": "agent_a1", "profile": "Review", "plan": null, "round": 1 },
    { "role": "blind-reviewer", "agentId": "agent_b2", "profile": "Review", "plan": "upload-notifications.html", "round": 1 },
    { "role": "verifier", "agentId": "agent_c3", "profile": "Opus Builder", "plan": "upload-notifications.html", "round": 1 }
  ],
  "decisions": [
    { "at": "2026-12-15T11:40:00Z", "text": "Won't fix N2, rename only", "reason": "Nit, no behavior change", "ref": "N2" }
  ],
  "escalations": [
    {
      "id": "E1",
      "at": "2026-12-15T11:41:00Z",
      "question": "B1 wants rate limiting on the notify endpoint; done-1 needs updates within 5 s",
      "options": ["Rate limit at 10/s per user", "No limit, rely on auth"],
      "recommendation": "Rate limit: security first, 10/s still meets done-1",
      "status": "open",
      "answer": null,
      "ref": "B1"
    }
  ],
  "log": [
    { "at": "2026-12-15T10:00:00Z", "text": "Run started on clean tree" },
    { "at": "2026-12-15T11:20:00Z", "text": "Gate green, 4 commits", "tone": "ok" },
    { "at": "2026-12-15T11:41:00Z", "text": "E1 asked: rate limit vs done-1", "tone": "ask" }
  ]
}
```
