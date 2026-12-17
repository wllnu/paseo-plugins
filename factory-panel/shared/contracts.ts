import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** Written by the agent following the paseo-factory skill. */
export const FACTORY_DIR = ".paseo/factory";
export const PLAN_DIR = ".paseo/plans";
export const REVIEW_DIR = ".paseo/reviews";
/** Finished runs, inside the repository's shared git directory so they outlive worktrees. */
export const ARCHIVE_DIR = "paseo/archive";

export const STAGES = ["interview", "plan", "plan-review", "approval", "build", "review", "triage", "fix", "done"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_LABEL: Record<Stage, string> = {
  interview: "Interview",
  plan: "Plan",
  "plan-review": "Plan review",
  approval: "Approval",
  build: "Build",
  review: "Review",
  triage: "Triage",
  fix: "Fix",
  done: "Done",
};

export const RUN_STATUSES = ["running", "waiting", "blocked", "stopped", "done"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export const PLAN_STATUSES = ["pending", "building", "reviewing", "fixing", "done", "blocked"] as const;
export const ROLES = ["plan-critic", "blind-reviewer", "verifier"] as const;
export type Role = (typeof ROLES)[number];

/** Agents write enum values in whatever case and separator they like. */
function lowerKebab(value: unknown): unknown {
  return typeof value === "string" ? value.trim().toLowerCase().replace(/[\s_]+/g, "-") : value;
}
const looseEnum = <T extends readonly [string, ...string[]]>(values: T) => z.preprocess(lowerKebab, z.enum(values));

/** Accepts `2` and `"2"`. */
const positiveInt = z.preprocess(
  (value) => (typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value),
  z.number().int().positive(),
);

/** A git revision. Plain characters only and no leading dash, so git can never read it as an option. */
export const gitRefSchema = z
  .string()
  .trim()
  .regex(/^(?!-)[A-Za-z0-9._/@^~{}-]{1,200}$/, "must be a commit SHA, branch, or tag");

/** A file name inside one of the `.paseo/` folders, never a path. */
const fileName = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "must be a file name without folders");

export const runPlanSchema = z.object({
  file: fileName,
  order: positiveInt.default(1),
  approval: looseEnum(["user", "self"]).nullish(),
  approvalReason: z.string().nullish(),
  status: looseEnum(PLAN_STATUSES).default("pending"),
  base: gitRefSchema.nullish(),
  reviews: z.array(fileName).default([]),
});
export type RunPlan = z.infer<typeof runPlanSchema>;

export const runAgentSchema = z.object({
  role: looseEnum(ROLES),
  agentId: z.string().trim().min(1),
  profile: z.string().nullish(),
  plan: z.string().nullish(),
  round: positiveInt.default(1),
});
export type RunAgent = z.infer<typeof runAgentSchema>;

export const decisionSchema = z.object({
  at: z.string().nullish(),
  text: z.string().trim().min(1),
  reason: z.string().nullish(),
  ref: z.string().nullish(),
});
export type Decision = z.infer<typeof decisionSchema>;

export const escalationSchema = z.object({
  id: z.string().trim().min(1),
  at: z.string().nullish(),
  question: z.string().trim().min(1),
  options: z.array(z.string()).default([]),
  recommendation: z.string().nullish(),
  status: looseEnum(["open", "answered"]).default("open"),
  answer: z.string().nullish(),
  ref: z.string().nullish(),
});
export type Escalation = z.infer<typeof escalationSchema>;

export const logEntrySchema = z.object({
  at: z.string().nullish(),
  text: z.string().trim().min(1),
  tone: looseEnum(["ok", "warn", "ask", "risk"]).nullish(),
});
export type LogEntry = z.infer<typeof logEntrySchema>;

const runFields = {
  version: z.literal(1).optional(),
  title: z.string().trim().min(1),
  request: z.string().nullish(),
  createdAt: z.string().nullish(),
  updatedAt: z.string().nullish(),
  stage: looseEnum(STAGES),
  status: looseEnum(RUN_STATUSES).default("running"),
  base: gitRefSchema.nullish(),
  branch: z.string().nullish(),
  currentPlan: z.string().nullish(),
  critique: z.string().nullish(),
};

/** Top level of a run file. Array items are validated one by one, so one bad entry does not hide the run. */
export const runEnvelopeSchema = z.object({
  ...runFields,
  plans: z.array(z.unknown()).default([]),
  agents: z.array(z.unknown()).default([]),
  decisions: z.array(z.unknown()).default([]),
  escalations: z.array(z.unknown()).default([]),
  log: z.array(z.unknown()).default([]),
});

export const runSchema = z.object({
  ...runFields,
  plans: z.array(runPlanSchema),
  agents: z.array(runAgentSchema),
  decisions: z.array(decisionSchema),
  escalations: z.array(escalationSchema),
  log: z.array(logEntrySchema),
});
export type Run = z.infer<typeof runSchema>;

export const runSummarySchema = z.object({
  /** File name inside the factory directory, e.g. `upload-notify.json`. */
  name: z.string(),
  title: z.string(),
  stage: z.enum(STAGES).nullable(),
  status: z.enum(RUN_STATUSES).nullable(),
  openEscalations: z.number(),
  modifiedAt: z.number(),
  valid: z.boolean(),
});
export type RunSummary = z.infer<typeof runSummarySchema>;

/** `summary.json` of an archived run. Read leniently: a bad field is dropped, not fatal. */
export const archiveSummarySchema = z.object({
  run: z.string().trim().min(1).optional().catch(undefined),
  title: z.string().trim().min(1).optional().catch(undefined),
  status: looseEnum(RUN_STATUSES).optional().catch(undefined),
  branch: z.string().nullish().catch(undefined),
  worktree: z.string().nullish().catch(undefined),
  head: gitRefSchema.optional().catch(undefined),
  archivedAt: z.string().optional().catch(undefined),
});

export const archivedRunSchema = z.object({
  /** Folder name inside the archive, e.g. `2026-12-15-upload-notify`. */
  name: z.string(),
  /** The run's slug, the name of its live run file without `.json`. */
  run: z.string(),
  title: z.string(),
  status: z.enum(RUN_STATUSES).nullable(),
  branch: z.string().nullable(),
  worktree: z.string().nullable(),
  archivedAt: z.number(),
  valid: z.boolean(),
});
export type ArchivedRun = z.infer<typeof archivedRunSchema>;

export const planProgressSchema = z.object({ total: z.number(), done: z.number(), doing: z.number() });
export type PlanProgress = z.infer<typeof planProgressSchema>;

/** What the plan file itself says, next to what the run file says about it. */
export const planInfoSchema = z.object({
  file: z.string(),
  exists: z.boolean(),
  title: z.string().nullable(),
  planStatus: z.string().nullable(),
  revision: z.string().nullable(),
  progress: planProgressSchema,
});
export type PlanInfo = z.infer<typeof planInfoSchema>;

export const reviewInfoSchema = z.object({
  name: z.string(),
  exists: z.boolean(),
  valid: z.boolean(),
  title: z.string().nullable(),
  reviewer: z.string().nullable(),
  verdict: z.string().nullable(),
  counts: z.object({ blocking: z.number(), "should-fix": z.number(), nit: z.number() }),
  fixed: z.number(),
  wontFix: z.number(),
  open: z.number(),
});
export type ReviewInfo = z.infer<typeof reviewInfoSchema>;

export const commitSchema = z.object({ sha: z.string(), short: z.string(), subject: z.string(), at: z.string() });
export type Commit = z.infer<typeof commitSchema>;

export const critiqueInfoSchema = z.object({ points: z.number(), verdict: z.string().nullable() });
export type CritiqueInfo = z.infer<typeof critiqueInfoSchema>;

const directory = z.string().min(1);
export const RUN_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;
export const ARCHIVE_NAME_PATTERN = /^\d{4}-\d{2}-\d{2}-[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const listRunsRpc = defineRpc({
  name: "factory.runs.list",
  input: z.object({ directory }),
  output: z.object({ runs: z.array(runSummarySchema), factoryDir: z.string() }),
});

export const listArchiveRpc = defineRpc({
  name: "factory.archive.list",
  input: z.object({ directory }),
  output: z.object({
    /** The repository's shared git directory, the same for all its worktrees; null outside git. */
    repository: z.string().nullable(),
    runs: z.array(archivedRunSchema),
  }),
});

export const readRunRpc = defineRpc({
  name: "factory.runs.read",
  input: z
    .object({ directory, name: z.string(), archived: z.boolean().optional() })
    .refine((input) => (input.archived ? ARCHIVE_NAME_PATTERN : RUN_NAME_PATTERN).test(input.name), {
      message: "name must be a run file name, or an archive folder name for an archived run",
      path: ["name"],
    }),
  output: z.object({
    run: runSchema.nullable(),
    /** Validation problems, one line each. Non-empty with a run means some entries were skipped. */
    problems: z.array(z.string()),
    modifiedAt: z.number(),
    plans: z.array(planInfoSchema),
    reviews: z.array(reviewInfoSchema),
    critique: critiqueInfoSchema.nullable(),
    /** Commits from the run's base to HEAD, oldest first. */
    commits: z.array(commitSchema),
    commitsError: z.string().nullable(),
    /** Entries in `git status --porcelain`; null when git could not tell or the run is archived. */
    uncommitted: z.number().nullable(),
  }),
});
