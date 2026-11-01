import { createReadStream } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { type ContextItem, estimateTokens, firstLine, sumTokens } from "../shared/estimate.ts";
import type { fixedContext } from "../shared/fixed";

// Transcript attachment types that Claude Code renders into the context, grouped for display.
// Anything else it renders (date, environment, reminders) lands in OTHER.
const ATTACHMENT_LABELS: Record<string, string> = {
  instructions: "Memory files",
  skill_listing: "Skills list",
  agent_listing_delta: "Subagent types",
  deferred_tools_delta: "MCP and deferred tools",
  mcp_instructions_delta: "MCP server instructions",
};
const TITLES: Record<string, string> = {
  skill_listing: "Skill names and descriptions",
  agent_listing_delta: "Subagent type descriptions",
  deferred_tools_delta: "Tool names announced to the agent",
  mcp_instructions_delta: "Instructions from MCP servers",
};
const SYSTEM_PROMPT = "System prompt";
const TOOLS = "Built-in tools";
const OTHER = "Environment and reminders";
const HIDDEN_REASONING = "Hidden reasoning";

// lazy: each item's text is cut to this many characters to keep the RPC reply small.
// Upgrade path: a second RPC that returns one item's full text on demand.
const MAX_ITEM_TEXT = 8000;

function item(title: string, text: string): ContextItem {
  return {
    title: firstLine(title),
    text: text.slice(0, MAX_ITEM_TEXT),
    tokens: estimateTokens(text.length),
  };
}

function text(value: unknown) {
  if (typeof value === "string") return value;
  return value == null ? "" : JSON.stringify(value, null, 2);
}

function renderedText(rendered: unknown) {
  if (!Array.isArray(rendered)) return "";
  return rendered
    .map((block) => (typeof block?.content === "string" ? block.content : ""))
    .join("\n");
}

async function findTranscript(sessionId: string) {
  const projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");
  for (const project of await readdir(projects).catch(() => [])) {
    const file = join(projects, project, `${sessionId}.jsonl`);
    if (await access(file).then(() => true, () => false)) return file;
  }
  return null;
}

// lazy: reads Claude Code's private transcript format, which can change between releases;
// unknown shapes are skipped, so a format change shrinks the split instead of failing.
// Upgrade path: a Paseo or provider API that reports the context breakdown.
/** `until` (epoch ms) leaves out everything the transcript recorded later. */
export async function measureTranscript(file: string, until?: number) {
  const parts = new Map<string, ContextItem[]>();
  const add = (label: string, ...items: ContextItem[]) =>
    parts.set(label, [...(parts.get(label) ?? []), ...items]);

  // Output tokens and visible characters per API message; a message spans one line per block.
  const outputs = new Map<string, { tokens: number; visible: number }>();

  for await (const line of createInterface({ input: createReadStream(file) })) {
    if (
      !line.includes('"type":"attachment"') &&
      !line.includes('"type":"assistant"') &&
      !line.includes('"compact_boundary"')
    ) {
      continue;
    }
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (until != null && Date.parse(entry?.timestamp) > until) continue;
    if (entry?.type === "system" && entry.subtype === "compact_boundary") {
      outputs.clear();
      continue;
    }
    if (entry?.type === "assistant") {
      // Subagent turns run in their own context.
      if (!entry.isSidechain) countOutput(outputs, entry.message);
      continue;
    }
    const attachment = entry?.attachment;
    if (!attachment || typeof attachment.type !== "string") continue;

    if (attachment.type === "prompt_snapshot") {
      // Each snapshot is the whole prompt, so the latest replaces earlier ones.
      if (Array.isArray(attachment.systemPrompt)) {
        parts.set(
          SYSTEM_PROMPT,
          [attachment.cliPrefix, ...attachment.systemPrompt]
            .filter((block) => typeof block === "string" && block.trim())
            .map((block: string) => item(block, block)),
        );
      }
      if (Array.isArray(attachment.tools)) {
        parts.set(
          TOOLS,
          attachment.tools.map((tool: { name?: unknown; description?: unknown; schema?: unknown }) =>
            item(text(tool.name), `${text(tool.description)}\n\n${text(tool.schema)}`),
          ),
        );
      }
      continue;
    }

    const rendered = renderedText(entry.rendered);
    if (!rendered) continue;
    const label = ATTACHMENT_LABELS[attachment.type] ?? OTHER;
    // A listing marked initial is sent again in full (after a compaction, for example).
    if (attachment.isInitial === true) parts.delete(label);
    if (attachment.type === "instructions" && Array.isArray(attachment.files)) {
      add(
        label,
        ...attachment.files.map((memory: { path?: unknown; content?: unknown }) =>
          item(text(memory.path), text(memory.content)),
        ),
      );
      continue;
    }
    add(label, item(TITLES[attachment.type] ?? attachment.type.replaceAll("_", " "), rendered));
    if (Array.isArray(attachment.surfacedDefinitions)) {
      add(
        label,
        ...attachment.surfacedDefinitions.map((tool: { name?: unknown; definition?: unknown }) =>
          item(text(tool.name), text(tool.definition)),
        ),
      );
    }
  }

  const hidden = hiddenReasoning(outputs);
  if (hidden) add(HIDDEN_REASONING, hidden);

  return [...parts]
    .map(([label, items]) => ({
      label,
      tokens: sumTokens(items),
      items: items.sort((a, b) => b.tokens - a.tokens),
    }))
    .filter((part) => part.tokens > 0);
}

function countOutput(
  outputs: Map<string, { tokens: number; visible: number }>,
  message: { id?: unknown; usage?: { output_tokens?: unknown }; content?: unknown } | undefined,
) {
  if (typeof message?.id !== "string") return;
  const counts = outputs.get(message.id) ?? { tokens: 0, visible: 0 };
  const tokens = message.usage?.output_tokens;
  // Every line of a message repeats its usage; the largest is the final count.
  if (typeof tokens === "number") counts.tokens = Math.max(counts.tokens, tokens);
  for (const block of Array.isArray(message.content) ? message.content : []) {
    if (block?.type === "thinking") counts.visible += text(block.thinking).length;
    else if (block?.type === "text") counts.visible += text(block.text).length;
    else if (block?.type === "tool_use") counts.visible += JSON.stringify(block.input ?? null).length;
  }
  outputs.set(message.id, counts);
}

// lazy: assumes earlier turns' thinking stays in the context, as it does for the models that keep
// thinking blocks, and that the 4-characters-per-token estimate holds for the visible part.
// Upgrade path: subtract the visible part with the provider's tokenizer.
/**
 * The reasoning the timeline only shows in summary: Claude reports every output token, and the
 * replies, thinking summaries and tool inputs the timeline already counts explain only part of it.
 */
function hiddenReasoning(outputs: Map<string, { tokens: number; visible: number }>) {
  let output = 0;
  let hidden = 0;
  for (const { tokens, visible } of outputs.values()) {
    output += tokens;
    hidden += Math.max(0, tokens - estimateTokens(visible));
  }
  if (hidden === 0) return null;
  return {
    title: "Thinking the agent did not show",
    text: `Claude reported ${output} output tokens since the last compaction. The replies, thinking summaries and tool inputs in the timeline explain about ${output - hidden} of them; the other ${hidden} are reasoning the timeline shows only in summary.`,
    tokens: hidden,
  };
}

/** Fixed context parts read from the Claude transcript; empty for other providers. */
export async function measureFixedParts(
  runtimeInfo: { provider: string; sessionId: string | null } | null,
  until?: number,
) {
  const sessionId = runtimeInfo?.sessionId;
  // The session ID becomes a file name, so accept only the characters Claude Code uses.
  if (runtimeInfo?.provider !== "claude" || !sessionId || !/^[\w-]+$/.test(sessionId)) return [];
  const file = await findTranscript(sessionId);
  return file ? await measureTranscript(file, until) : [];
}

export async function measureFixedContext(
  { agentId }: RpcInput<typeof fixedContext>,
  { paseo }: PluginHandlerContext,
): Promise<RpcOutput<typeof fixedContext>> {
  const agent = paseo.agents.ref(agentId);
  await agent.refresh();
  return { parts: await measureFixedParts(agent.runtimeInfo) };
}
