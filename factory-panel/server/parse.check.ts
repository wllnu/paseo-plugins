// Run: node server/parse.check.ts (Node 23.6+)
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseGitLog, parseRun, readCritiqueInfo, readPlanInfo, readProgress, readReviewInfo } from "./parse.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

const repo = path.resolve(import.meta.dirname, "../..");

// The example in the skill's run format must stay valid against the schema the panel uses.
const format = readFileSync(path.join(repo, "skills/paseo-factory/references/run-format.md"), "utf8");
const example = format.match(/## Example\s+```json\n([\s\S]*?)\n```/)?.[1];
if (!example) throw new Error("run-format.md: no JSON example found");
const parsed = parseRun(example);
equal(parsed.problems, [], "doc example has no problems");
equal(parsed.run?.stage, "triage", "doc example stage");
equal(parsed.run?.agents.map((agent) => agent.role), ["plan-critic", "blind-reviewer", "verifier"], "doc example roles");
equal(parsed.run?.escalations[0]?.status, "open", "doc example escalation");

// One bad entry is reported and skipped; the rest of the run survives. Loose enum spellings are accepted.
const loose = parseRun(
  JSON.stringify({
    title: "x",
    stage: "Plan Review",
    status: "WAITING",
    plans: [
      { file: "b.html", order: "2" },
      { file: "../escape.html", order: 1 },
      { file: "a.html", order: 1 },
    ],
    agents: [{ role: "verifier" }],
  }),
);
equal(loose.run?.stage, "plan-review", "stage normalized");
equal(loose.run?.status, "waiting", "status normalized");
equal(loose.run?.plans.map((plan) => plan.file), ["a.html", "b.html"], "plans sorted, path rejected");
equal(loose.problems.length, 2, "two problems reported");
equal(parseRun("{").run, null, "invalid JSON");
equal(parseRun(JSON.stringify({ stage: "build" })).run, null, "missing title");

// Progress counts only direct criteria of ul.checks, not lists nested in their details.
const html = `<ul class="facts"><li>Size</li></ul>
<ul class="checks">
<li id="done-1" class="done">A<details><ul><li class="done">nested</li></ul></details></li>
<li id="done-2" class="doing">B</li>
<li id="done-3">C</li>
</ul>
<ol><li class="done">elsewhere</li></ol>`;
equal(readProgress(html), { total: 3, done: 1, doing: 1 }, "progress");

const template = readFileSync(path.join(repo, "skills/paseo-plan/references/plan-template.html"), "utf8");
const info = readPlanInfo("t.html", template);
equal([info.title, info.planStatus, info.revision, info.progress.total], ["Notify users when uploads finish", "review", "1", 4], "plan template");
equal(readPlanInfo("gone.html", null).exists, false, "missing plan");

const review = readReviewInfo(
  "r.json",
  JSON.stringify({
    title: "Review",
    reviewer: "blind (codex)",
    verdict: "changes-requested",
    findings: [
      { severity: "blocking", resolution: { status: "fixed" } },
      { severity: "should fix" },
      { severity: "nitpick", resolution: { status: "wont-fix" } },
    ],
  }),
);
equal([review.counts, review.fixed, review.wontFix, review.open], [{ blocking: 1, "should-fix": 1, nit: 1 }, 1, 1, 1], "review counts");
equal(readReviewInfo("r.json", "not json").valid, false, "invalid review");

equal(
  readCritiqueInfo("## 1. a.html #done-2: X\nSeverity: nit\n\n## 2. a.html #task-1: Y\n\n## Verdict\nnot ready, done-2 cannot be checked\n"),
  { points: 2, verdict: "not ready, done-2 cannot be checked" },
  "critique",
);

equal(parseGitLog("abc\x1fa\x1ffeat: x\x1f2026-12-15T10:00:00Z\n\n"), [{ sha: "abc", short: "a", subject: "feat: x", at: "2026-12-15T10:00:00Z" }], "git log");

console.log("parse checks passed");
