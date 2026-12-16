// Run: node server/runs.check.ts (Node 23.6+). Builds a throwaway git repository in the temp folder.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { listRuns, readRun } from "./runs.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function rejects(promise: Promise<unknown>, label: string) {
  try {
    await promise;
  } catch {
    return;
  }
  throw new Error(`${label}: expected a rejection`);
}

const dir = mkdtempSync(path.join(tmpdir(), "factory-check-"));
const git = (...args: string[]) =>
  execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();

try {
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "start");
  const base = git("rev-parse", "HEAD");
  writeFileSync(path.join(dir, "a.txt"), "a");
  git("add", "a.txt");
  git("commit", "-q", "-m", "feat: add a");
  git("commit", "-q", "--allow-empty", "-m", "fix: tidy a");
  writeFileSync(path.join(dir, "dirty.txt"), "x");

  mkdirSync(path.join(dir, ".paseo/factory"), { recursive: true });
  mkdirSync(path.join(dir, ".paseo/plans"), { recursive: true });
  mkdirSync(path.join(dir, ".paseo/reviews"), { recursive: true });
  writeFileSync(path.join(dir, ".git/info/exclude"), ".paseo/\n");
  writeFileSync(
    path.join(dir, ".paseo/plans/p.html"),
    '<title>Plan: Thing</title><meta name="plan-status" content="approved"><ul class="checks"><li class="done">a</li><li>b</li></ul>',
  );
  writeFileSync(path.join(dir, ".paseo/reviews/p-1-blind.json"), JSON.stringify({ title: "R", findings: [{ severity: "blocking" }] }));
  writeFileSync(path.join(dir, ".paseo/factory/p.critique.md"), "## 1. p.html #done-1: X\n\n## Verdict\nready\n");
  writeFileSync(
    path.join(dir, ".paseo/factory/p.json"),
    JSON.stringify({
      title: "Thing",
      stage: "review",
      status: "running",
      base,
      critique: ".paseo/factory/p.critique.md",
      plans: [{ file: "p.html", order: 1, reviews: ["p-1-blind.json", "p-1-verify.json"] }],
      escalations: [{ id: "E1", question: "q", status: "open" }],
    }),
  );

  const list = await listRuns({ directory: dir });
  equal(list.runs.map((run) => [run.name, run.stage, run.openEscalations]), [["p.json", "review", 1]], "list");

  const result = await readRun({ directory: dir, name: "p.json" });
  equal(result.problems, [], "no problems");
  equal(result.commits.map((commit) => commit.subject), ["feat: add a", "fix: tidy a"], "commits since base, oldest first");
  equal(result.commitsError, null, "no git error");
  equal(result.uncommitted, 1, "one untracked file, .paseo excluded");
  equal([result.plans[0]?.title, result.plans[0]?.progress.done, result.plans[0]?.progress.total], ["Thing", 1, 2], "plan info");
  equal(result.reviews.map((review) => [review.name, review.exists, review.counts.blocking]), [["p-1-blind.json", true, 1], ["p-1-verify.json", false, 0]], "reviews");
  equal(result.critique, { points: 1, verdict: "ready" }, "critique");

  writeFileSync(path.join(dir, ".paseo/factory/bad-base.json"), JSON.stringify({ title: "B", stage: "build", base: "0".repeat(40) }));
  const badBase = await readRun({ directory: dir, name: "bad-base.json" });
  equal([badBase.commits.length, badBase.commitsError !== null], [0, true], "unknown base reports an error");

  await rejects(readRun({ directory: "relative/path", name: "p.json" }), "relative directory");
  await rejects(readRun({ directory: dir, name: "../plans/p.html" }), "path escape");

  console.log("runs checks passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
