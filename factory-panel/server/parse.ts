import type { z } from "zod";
import {
  decisionSchema,
  escalationSchema,
  logEntrySchema,
  runAgentSchema,
  runEnvelopeSchema,
  runPlanSchema,
  type CritiqueInfo,
  type Commit,
  type PlanInfo,
  type PlanProgress,
  type ReviewInfo,
  type Run,
} from "../shared/contracts.ts";

function formatIssues(error: z.ZodError, prefix: string): string[] {
  return error.issues.map((issue) => `${prefix}${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`);
}

function parseItems<T>(schema: z.ZodType<T>, items: unknown[], label: string, problems: string[]): T[] {
  const parsed: T[] = [];
  items.forEach((item, index) => {
    const result = schema.safeParse(item);
    if (result.success) parsed.push(result.data);
    else problems.push(...formatIssues(result.error, `${label}[${index}].`));
  });
  return parsed;
}

export interface ParsedRun {
  run: Run | null;
  problems: string[];
}

/** Validate the envelope, then each array entry on its own, so one malformed entry does not hide the run. */
export function parseRun(raw: string): ParsedRun {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    return { run: null, problems: [`Not valid JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }
  const envelope = runEnvelopeSchema.safeParse(json);
  if (!envelope.success) return { run: null, problems: formatIssues(envelope.error, "") };
  const problems: string[] = [];
  const { plans, agents, decisions, escalations, log, ...fields } = envelope.data;
  const run: Run = {
    ...fields,
    plans: parseItems(runPlanSchema, plans, "plans", problems).sort((a, b) => a.order - b.order),
    agents: parseItems(runAgentSchema, agents, "agents", problems),
    decisions: parseItems(decisionSchema, decisions, "decisions", problems),
    escalations: parseItems(escalationSchema, escalations, "escalations", problems),
    log: parseItems(logEntrySchema, log, "log", problems),
  };
  return { run, problems };
}

function attributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of tag.matchAll(/([a-zA-Z-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
    attrs[match[1].toLowerCase()] = match[3] ?? match[4] ?? "";
  }
  return attrs;
}

function hasClass(attrs: Record<string, string>, name: string): boolean {
  return (attrs.class ?? "").split(/\s+/).includes(name);
}

function decodeText(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

/**
 * Counts the direct items of every `ul.checks`, the plan's "Done when" criteria. The implementer marks them
 * `done` or `doing`. Nested lists inside a criterion's `details` are skipped by tracking list depth.
 */
export function readProgress(html: string): PlanProgress {
  const progress: PlanProgress = { total: 0, done: 0, doing: 0 };
  // Depth of lists inside the current `ul.checks`; 0 means outside any.
  let depth = 0;
  for (const match of html.matchAll(/<(\/?)(ul|ol|li)\b([^>]*)>/gi)) {
    const closing = match[1] === "/";
    const tag = match[2].toLowerCase();
    const attrs = attributes(match[3]);
    if (tag === "li") {
      if (!closing && depth === 1) {
        progress.total += 1;
        if (hasClass(attrs, "done")) progress.done += 1;
        else if (hasClass(attrs, "doing")) progress.doing += 1;
      }
      continue;
    }
    if (closing) {
      if (depth > 0) depth -= 1;
    } else if (depth > 0) {
      depth += 1;
    } else if (tag === "ul" && hasClass(attrs, "checks")) {
      depth = 1;
    }
  }
  return progress;
}

export function readPlanInfo(file: string, html: string | null): PlanInfo {
  if (html === null) return { file, exists: false, title: null, planStatus: null, revision: null, progress: { total: 0, done: 0, doing: 0 } };
  const meta: Record<string, string> = {};
  for (const match of html.matchAll(/<meta\b([^>]*)>/gi)) {
    const attrs = attributes(match[1]);
    if (attrs.name) meta[attrs.name] = attrs.content ?? "";
  }
  const title = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? null;
  return {
    file,
    exists: true,
    title: title === null ? null : decodeText(title).replace(/^Plan:\s*/, "") || null,
    planStatus: meta["plan-status"] ?? null,
    revision: meta["plan-revision"] ?? null,
    progress: readProgress(html),
  };
}

const SEVERITY_ALIASES: Record<string, keyof ReviewInfo["counts"]> = {
  blocking: "blocking",
  blocker: "blocking",
  critical: "blocking",
  "must-fix": "blocking",
  "should-fix": "should-fix",
  shouldfix: "should-fix",
  major: "should-fix",
  nit: "nit",
  nitpick: "nit",
  nits: "nit",
  minor: "nit",
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Counts only: the review panel validates and shows the findings themselves. */
export function readReviewInfo(name: string, raw: string | null): ReviewInfo {
  const info: ReviewInfo = {
    name,
    exists: raw !== null,
    valid: false,
    title: null,
    reviewer: null,
    verdict: null,
    counts: { blocking: 0, "should-fix": 0, nit: 0 },
    fixed: 0,
    wontFix: 0,
    open: 0,
  };
  if (raw === null) return info;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return info;
  }
  if (!json || typeof json !== "object" || !Array.isArray((json as { findings?: unknown }).findings)) return info;
  const review = json as Record<string, unknown> & { findings: unknown[] };
  info.valid = true;
  info.title = text(review.title);
  info.reviewer = text(review.reviewer);
  info.verdict = text(review.verdict);
  for (const finding of review.findings) {
    if (!finding || typeof finding !== "object") continue;
    const { severity, resolution } = finding as { severity?: unknown; resolution?: { status?: unknown } | null };
    const key = typeof severity === "string" ? SEVERITY_ALIASES[severity.trim().toLowerCase().replace(/[\s_]+/g, "-")] : undefined;
    if (key) info.counts[key] += 1;
    if (resolution?.status === "fixed") info.fixed += 1;
    else if (resolution?.status === "wont-fix") info.wontFix += 1;
    else info.open += 1;
  }
  return info;
}

/** The critique is markdown: one `## N. …` heading per point, then `## Verdict` and a line. */
export function readCritiqueInfo(markdown: string): CritiqueInfo {
  const points = [...markdown.matchAll(/^##\s+\d+\./gm)].length;
  const verdict = markdown.match(/^##\s+Verdict\s*\n+([^\n]+)/im)?.[1]?.trim() ?? null;
  return { points, verdict };
}

export const GIT_LOG_FORMAT = "%H%x1f%h%x1f%s%x1f%aI";

export function parseGitLog(stdout: string): Commit[] {
  return stdout
    .split("\n")
    .filter((line) => line.includes("\x1f"))
    .map((line) => {
      const [sha = "", short = "", subject = "", at = ""] = line.split("\x1f");
      return { sha, short, subject, at };
    });
}
