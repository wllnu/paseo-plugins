import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  FACTORY_DIR,
  PLAN_DIR,
  REVIEW_DIR,
  RUN_NAME_PATTERN,
  gitRefSchema,
  type Commit,
  type RunSummary,
  type listRunsRpc,
  type readRunRpc,
} from "../shared/contracts.ts";
import { GIT_LOG_FORMAT, parseGitLog, parseRun, readCritiqueInfo, readPlanInfo, readReviewInfo } from "./parse.ts";

const MAX_COMMITS = 200;

function workspaceDirectory(directory: string): string {
  if (!path.isAbsolute(directory)) throw new Error("Workspace directory must be an absolute path.");
  return directory;
}

/** Resolves `name` inside `<workspace>/<folder>`, refusing anything that would leave that folder. */
function fileIn(directory: string, folder: string, name: string): string {
  const dir = path.resolve(workspaceDirectory(directory), folder);
  const resolved = path.resolve(dir, name);
  if (path.dirname(resolved) !== dir) throw new Error(`${name} must be a file name inside ${folder}.`);
  return resolved;
}

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function git(cwd: string, args: string[]) {
  return execCommand("git", args, {
    cwd,
    timeout: 10_000,
    maxBuffer: 8 * 1024 * 1024,
    // Optional locks off: a read-only status must not take index.lock while the agent is committing.
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
  });
}

async function listCommits(directory: string, base: string | null | undefined): Promise<{ commits: Commit[]; error: string | null }> {
  if (!base) return { commits: [], error: null };
  const ref = gitRefSchema.safeParse(base);
  if (!ref.success) return { commits: [], error: `Invalid base "${base}".` };
  try {
    const { stdout } = await git(directory, [
      "log",
      "--reverse",
      `--max-count=${MAX_COMMITS}`,
      `--format=${GIT_LOG_FORMAT}`,
      "--no-color",
      `${ref.data}..HEAD`,
      "--",
    ]);
    return { commits: parseGitLog(stdout), error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/unknown revision|bad revision|invalid object name/i.test(message)) {
      return { commits: [], error: `Git does not know the run's base ${base.slice(0, 12)}. The history may have been rewritten.` };
    }
    return { commits: [], error: message.split("\n")[0] ?? message };
  }
}

async function countUncommitted(directory: string): Promise<number | null> {
  try {
    const { stdout } = await git(directory, ["status", "--porcelain"]);
    return stdout.split("\n").filter(Boolean).length;
  } catch {
    return null;
  }
}

/** Summaries are cached by mtime: the panel polls the list every couple of seconds. */
const summaryCache = new Map<string, { modifiedAt: number; summary: RunSummary }>();

async function summarize(file: string, name: string, modifiedAt: number): Promise<RunSummary> {
  const cached = summaryCache.get(file);
  if (cached && cached.modifiedAt === modifiedAt) return cached.summary;
  const { run } = parseRun((await readIfExists(file)) ?? "");
  const summary: RunSummary = {
    name,
    title: run?.title ?? name.replace(/\.json$/, ""),
    stage: run?.stage ?? null,
    status: run?.status ?? null,
    openEscalations: run?.escalations.filter((escalation) => escalation.status === "open").length ?? 0,
    modifiedAt,
    valid: run !== null,
  };
  summaryCache.set(file, { modifiedAt, summary });
  return summary;
}

export async function listRuns({ directory }: RpcInput<typeof listRunsRpc>): Promise<RpcOutput<typeof listRunsRpc>> {
  const dir = path.join(workspaceDirectory(directory), FACTORY_DIR);
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { runs: [], factoryDir: dir };
    throw error;
  }
  const runs = await Promise.all(
    entries
      .filter((entry) => RUN_NAME_PATTERN.test(entry))
      .map(async (name) => {
        const file = path.join(dir, name);
        const stat = await fs.stat(file).catch(() => null);
        return stat?.isFile() ? summarize(file, name, stat.mtimeMs) : null;
      }),
  );
  return {
    runs: runs.filter((run): run is RunSummary => run !== null).sort((a, b) => b.modifiedAt - a.modifiedAt),
    factoryDir: dir,
  };
}

export async function readRun({ directory, name }: RpcInput<typeof readRunRpc>): Promise<RpcOutput<typeof readRunRpc>> {
  const file = fileIn(directory, FACTORY_DIR, name);
  const [raw, stat] = await Promise.all([fs.readFile(file, "utf8"), fs.stat(file)]);
  const { run, problems } = parseRun(raw);

  const planFiles = run?.plans.map((plan) => plan.file) ?? [];
  const reviewFiles = [...new Set(run?.plans.flatMap((plan) => plan.reviews) ?? [])];
  const critiqueName = run?.critique ? path.basename(run.critique) : null;

  const [plans, reviews, critique, history, uncommitted] = await Promise.all([
    Promise.all(planFiles.map(async (plan) => readPlanInfo(plan, await readIfExists(fileIn(directory, PLAN_DIR, plan))))),
    Promise.all(reviewFiles.map(async (review) => readReviewInfo(review, await readIfExists(fileIn(directory, REVIEW_DIR, review))))),
    critiqueName
      ? readIfExists(fileIn(directory, FACTORY_DIR, critiqueName)).then((markdown) => (markdown === null ? null : readCritiqueInfo(markdown)))
      : Promise.resolve(null),
    listCommits(directory, run?.base),
    countUncommitted(directory),
  ]);

  return {
    run,
    problems,
    modifiedAt: stat.mtimeMs,
    plans,
    reviews,
    critique,
    commits: history.commits,
    commitsError: history.error,
    uncommitted,
  };
}
