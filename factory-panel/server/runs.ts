import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import { execCommand } from "@getpaseo/plugin/server";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  ARCHIVE_DIR,
  ARCHIVE_NAME_PATTERN,
  FACTORY_DIR,
  PLAN_DIR,
  REVIEW_DIR,
  RUN_NAME_PATTERN,
  archiveSummarySchema,
  gitRefSchema,
  type ArchivedRun,
  type Commit,
  type RunSummary,
  type listArchiveRpc,
  type listRunsRpc,
  type readRunRpc,
} from "../shared/contracts.ts";
import { GIT_LOG_FORMAT, parseGitLog, parseRun, readCritiqueInfo, readPlanInfo, readReviewInfo } from "./parse.ts";

const MAX_COMMITS = 200;

function workspaceDirectory(directory: string): string {
  if (!path.isAbsolute(directory)) throw new Error("Workspace directory must be an absolute path.");
  return directory;
}

/** Resolves `name` directly inside `dir`, refusing anything that would leave it. */
function fileIn(dir: string, name: string): string {
  const resolved = path.resolve(dir, name);
  if (path.dirname(resolved) !== path.resolve(dir)) throw new Error(`${name} must be a name directly inside ${dir}.`);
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

async function listCommits(directory: string, base: string | null | undefined, head: string): Promise<{ commits: Commit[]; error: string | null }> {
  if (!base) return { commits: [], error: null };
  const ref = gitRefSchema.safeParse(base);
  if (!ref.success) return { commits: [], error: `Invalid base "${base}".` };
  const headRef = gitRefSchema.safeParse(head);
  if (!headRef.success) return { commits: [], error: `Invalid head "${head}".` };
  try {
    const { stdout } = await git(directory, [
      "log",
      "--reverse",
      `--max-count=${MAX_COMMITS}`,
      `--format=${GIT_LOG_FORMAT}`,
      "--no-color",
      `${ref.data}..${headRef.data}`,
      "--",
    ]);
    return { commits: parseGitLog(stdout), error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/unknown revision|bad revision|invalid object name/i.test(message)) {
      return { commits: [], error: `Git no longer knows the run's commits (${base.slice(0, 12)}..${head.slice(0, 12)}). The history may have been rewritten or the branch deleted.` };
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

/** The archive of the repository `directory` belongs to, or null outside git. A worktree never changes repository, so this is cached. */
const archiveRoots = new Map<string, { repository: string; root: string } | null>();

async function archiveRoot(directory: string): Promise<{ repository: string; root: string } | null> {
  const cached = archiveRoots.get(directory);
  if (cached !== undefined) return cached;
  let result: { repository: string; root: string } | null = null;
  try {
    const { stdout } = await git(workspaceDirectory(directory), ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const repository = stdout.trim();
    if (repository) result = { repository, root: path.join(repository, ARCHIVE_DIR) };
  } catch {
    result = null;
  }
  archiveRoots.set(directory, result);
  return result;
}

async function readJson(file: string): Promise<unknown> {
  const raw = await readIfExists(file);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Summaries are cached by mtime: the panel polls the list every couple of seconds. */
const summaryCache = new Map<string, { modifiedAt: number; summary: RunSummary }>();
const archivedCache = new Map<string, { modifiedAt: number; run: ArchivedRun }>();

async function summarizeArchived(runDir: string, name: string): Promise<ArchivedRun | null> {
  const stat = await fs.stat(path.join(runDir, "run.json")).catch(() => null);
  if (!stat?.isFile()) return null;
  const summaryStat = await fs.stat(path.join(runDir, "summary.json")).catch(() => null);
  const modifiedAt = Math.max(stat.mtimeMs, summaryStat?.mtimeMs ?? 0);
  const cached = archivedCache.get(runDir);
  if (cached && cached.modifiedAt === modifiedAt) return cached.run;

  const summary = archiveSummarySchema.safeParse((await readJson(path.join(runDir, "summary.json"))) ?? {});
  const { run } = parseRun((await readIfExists(path.join(runDir, "run.json"))) ?? "");
  const info = summary.success ? summary.data : {};
  const slug = name.replace(/^\d{4}-\d{2}-\d{2}-/, "");
  const archived: ArchivedRun = {
    name,
    run: info.run ?? slug,
    title: info.title ?? run?.title ?? slug,
    status: info.status ?? run?.status ?? null,
    branch: info.branch ?? run?.branch ?? null,
    worktree: info.worktree ?? null,
    archivedAt: (info.archivedAt && Date.parse(info.archivedAt)) || modifiedAt,
    valid: run !== null,
  };
  archivedCache.set(runDir, { modifiedAt, run: archived });
  return archived;
}

export async function listArchive({ directory }: RpcInput<typeof listArchiveRpc>): Promise<RpcOutput<typeof listArchiveRpc>> {
  const archive = await archiveRoot(directory);
  if (!archive) return { repository: null, runs: [] };
  let entries: string[];
  try {
    entries = await fs.readdir(archive.root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { repository: archive.repository, runs: [] };
    throw error;
  }
  const runs = await Promise.all(
    entries.filter((entry) => ARCHIVE_NAME_PATTERN.test(entry)).map((name) => summarizeArchived(path.join(archive.root, name), name)),
  );
  return {
    repository: archive.repository,
    runs: runs.filter((run): run is ArchivedRun => run !== null).sort((a, b) => b.archivedAt - a.archivedAt),
  };
}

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

/** Where one run's files live: the workspace's `.paseo/` for a live run, its archive folder for an archived one. */
interface RunSource {
  runFile: string;
  planDir: string;
  reviewDir: string;
  critique(name: string): string;
  head: string;
  live: boolean;
}

async function runSource(directory: string, name: string, archived: boolean | undefined): Promise<RunSource> {
  const workspace = workspaceDirectory(directory);
  if (!archived) {
    const factoryDir = path.join(workspace, FACTORY_DIR);
    return {
      runFile: fileIn(factoryDir, name),
      planDir: path.join(workspace, PLAN_DIR),
      reviewDir: path.join(workspace, REVIEW_DIR),
      critique: (critique) => fileIn(factoryDir, critique),
      head: "HEAD",
      live: true,
    };
  }
  const archive = await archiveRoot(directory);
  if (!archive) throw new Error(`${directory} is not inside a git repository, so it has no factory archive.`);
  const runDir = fileIn(archive.root, name);
  // The worktree may be gone, so its HEAD means nothing: the archive records where the run ended.
  const summary = archiveSummarySchema.safeParse((await readJson(path.join(runDir, "summary.json"))) ?? {});
  return {
    runFile: path.join(runDir, "run.json"),
    planDir: path.join(runDir, "plans"),
    reviewDir: path.join(runDir, "reviews"),
    critique: () => path.join(runDir, "critique.md"),
    head: (summary.success && summary.data.head) || "HEAD",
    live: false,
  };
}

export async function readRun({ directory, name, archived }: RpcInput<typeof readRunRpc>): Promise<RpcOutput<typeof readRunRpc>> {
  const source = await runSource(directory, name, archived);
  const [raw, stat] = await Promise.all([fs.readFile(source.runFile, "utf8"), fs.stat(source.runFile)]);
  const { run, problems } = parseRun(raw);

  const planFiles = run?.plans.map((plan) => plan.file) ?? [];
  const reviewFiles = [...new Set(run?.plans.flatMap((plan) => plan.reviews) ?? [])];
  const critiqueName = run?.critique ? path.basename(run.critique) : null;

  const [plans, reviews, critique, history, uncommitted] = await Promise.all([
    Promise.all(planFiles.map(async (plan) => readPlanInfo(plan, await readIfExists(fileIn(source.planDir, plan))))),
    Promise.all(reviewFiles.map(async (review) => readReviewInfo(review, await readIfExists(fileIn(source.reviewDir, review))))),
    critiqueName
      ? readIfExists(source.critique(critiqueName)).then((markdown) => (markdown === null ? null : readCritiqueInfo(markdown)))
      : Promise.resolve(null),
    listCommits(directory, run?.base, source.head),
    source.live ? countUncommitted(directory) : Promise.resolve(null),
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
