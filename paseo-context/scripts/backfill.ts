// Recomputes the timeline breakdown of saved turns from the timelines the local daemon still has.
// Fills records saved with an empty breakdown, and redoes Claude records, which before 2026-10-25
// only measured the turn that had just ended, re-reading their transcript as it was at each turn
// so they get hidden reasoning too. Keeps a copy at sessions.jsonl.bak.
// Run: node scripts/backfill.ts
import { copyFile, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPaseoClient } from "@getpaseo/client";
import type { AgentTimelineItem } from "@getpaseo/protocol/agent-types";
import { TIMELINE_LIMIT, estimateContext } from "../shared/estimate.ts";
import { type TurnRecord, countActivity } from "../shared/stats.ts";
import { measureFixedParts } from "../server/fixed.ts";
import { parseRecords } from "../server/stats.ts";

const FILE = join(homedir(), ".paseo-context", "sessions.jsonl");
const PAGE = 500;

const password = (await readFile(join(homedir(), ".paseo", "local-credential"), "utf8")).trim();
const client = createPaseoClient({
  url: "ws://127.0.0.1:6767/ws",
  password,
  connectTimeoutMs: 5000,
  reconnect: { enabled: false },
});
await client.connect();

async function fullTimeline(agentId: string) {
  const timeline = client.agents.ref(agentId).timeline;
  let page = await timeline.refetch({ direction: "tail", limit: PAGE, projection: "projected" });
  const entries = [...page.entries];
  while (page.hasOlder && page.startCursor) {
    page = await timeline.refetch({
      direction: "before",
      cursor: page.startCursor,
      limit: PAGE,
      projection: "projected",
    });
    if (page.entries.length === 0) break;
    entries.unshift(...page.entries);
  }
  return entries.map((entry) => ({ at: Date.parse(entry.timestamp), item: entry.item }));
}

const text = await readFile(FILE, "utf8");
const records = parseRecords(text);
if (records.length !== text.split("\n").filter(Boolean).length) {
  throw new Error("sessions.jsonl has lines that do not parse; fix or remove them first");
}

const needsWork = (record: TurnRecord) =>
  Object.keys(record.categories).length === 0 || record.provider === "claude";
const timelines = new Map<string, { at: number; item: AgentTimelineItem }[] | null>();
const runtimes = new Map<string, { provider: string; sessionId: string | null } | null>();
async function runtimeOf(agentId: string) {
  if (!runtimes.has(agentId)) {
    const handle = client.agents.ref(agentId);
    runtimes.set(agentId, await handle.refresh().then(() => handle.runtimeInfo, () => null));
  }
  return runtimes.get(agentId) ?? null;
}
let updated = 0;
let missing = 0;
const result = [];
for (const record of records) {
  if (!needsWork(record)) {
    result.push(record);
    continue;
  }
  if (!timelines.has(record.agentId)) {
    timelines.set(record.agentId, await fullTimeline(record.agentId).catch(() => null));
  }
  const timeline = timelines.get(record.agentId);
  const until = Date.parse(record.at);
  const items = (timeline ?? []).filter((entry) => entry.at <= until).map((entry) => entry.item);
  if (items.length === 0) {
    missing++;
    result.push(record);
    continue;
  }
  // Same window the hook measures now: the latest TIMELINE_LIMIT items.
  const estimate = estimateContext(items.slice(-TIMELINE_LIMIT));
  const fixed =
    record.provider === "claude" ? await measureFixedParts(await runtimeOf(record.agentId), until) : [];
  result.push({
    ...record,
    // A transcript Claude Code has since deleted measures nothing; keep what was saved then.
    fixed: fixed.length ? Object.fromEntries(fixed.map((part) => [part.label, part.tokens])) : record.fixed,
    ...countActivity(items),
    categories: Object.fromEntries(estimate.categories.map((c) => [c.category, c.tokens])),
    compacted: estimate.compacted,
  });
  updated++;
}
await client.close();

await copyFile(FILE, `${FILE}.bak`);
// Agents kept finishing turns while this ran; keep the lines the plugin appended meanwhile.
const appended = (await readFile(FILE, "utf8")).slice(text.length);
await writeFile(
  `${FILE}.tmp`,
  result.map((record) => `${JSON.stringify(record)}\n`).join("") + appended,
);
await rename(`${FILE}.tmp`, FILE);
console.log(`updated ${updated}, no timeline for ${missing}, untouched ${records.length - updated - missing}`);
