import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { usePaseo, useRpc, useWorkspace } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import {
  STAGES,
  STAGE_LABEL,
  listRunsRpc,
  readRunRpc,
  type Commit,
  type PlanInfo,
  type ReviewInfo,
  type Role,
  type Run,
  type RunAgent,
  type RunPlan,
  type RunStatus,
} from "../shared/contracts";

export const FACTORY_PANEL_ID = "factory";

const POLL_MS = 2500;
const AGENT_POLL_MS = 4000;
const LOG_PREVIEW = 8;

export type Navigation = PluginWorkspacePanelProps["navigation"];
type Paseo = ReturnType<typeof usePaseo>;
type AgentSnapshot = NonNullable<Awaited<ReturnType<ReturnType<Paseo["agents"]["ref"]>["refresh"]>>>["agent"];

const ROLE_LABEL: Record<Role, string> = {
  "plan-critic": "Plan critic",
  "blind-reviewer": "Blind reviewer",
  verifier: "Verifier",
};

export const STATUS_LABEL: Record<RunStatus, string> = {
  running: "Running",
  waiting: "Waiting on you",
  blocked: "Blocked",
  stopped: "Stopped",
  done: "Done",
};

export function statusColor(theme: PluginTheme, status: RunStatus | null): string {
  if (status === "waiting") return theme.colors.statusWarning;
  if (status === "blocked") return theme.colors.statusDanger;
  if (status === "done") return theme.colors.statusSuccess;
  if (status === "running") return theme.colors.accent;
  return theme.colors.foregroundMuted;
}

function toneColor(theme: PluginTheme, tone: string | null | undefined): string {
  if (tone === "ok") return theme.colors.statusSuccess;
  if (tone === "warn" || tone === "ask") return theme.colors.statusWarning;
  if (tone === "risk") return theme.colors.statusDanger;
  return theme.colors.foregroundMuted;
}

export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const seconds = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}

export function Dot({ color }: { color: string }) {
  return <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />;
}

export function Chip({ theme, label, color }: { theme: PluginTheme; label: string; color?: string }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: theme.colors.surface2,
      }}
    >
      {color ? <Dot color={color} /> : null}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600" }}>{label}</Text>
    </View>
  );
}

function Section({ theme, title, count, children }: { theme: PluginTheme; title: string; count?: number; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase" }}>
        {title}
        {count === undefined ? "" : ` · ${count}`}
      </Text>
      {children}
    </View>
  );
}

function Card({ theme, children, accent }: { theme: PluginTheme; children: ReactNode; accent?: string }) {
  return (
    <View
      style={{
        gap: 6,
        padding: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: accent ?? theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      {children}
    </View>
  );
}

function StageRail({ theme, run }: { theme: PluginTheme; run: Run }) {
  const current = STAGES.indexOf(run.stage);
  const planIndex = run.plans.findIndex((plan) => plan.file === run.currentPlan);
  const perPlan = run.plans.length > 1 && planIndex >= 0 && current >= STAGES.indexOf("build") && run.stage !== "done";
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
        {STAGES.map((stage, index) => {
          const past = index < current || run.stage === "done";
          const active = index === current && run.stage !== "done";
          const color = active ? statusColor(theme, run.status) : past ? theme.colors.statusSuccess : theme.colors.foregroundMuted;
          return (
            <View
              key={stage}
              accessibilityLabel={`${STAGE_LABEL[stage]}${active ? ", current" : past ? ", done" : ""}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: active ? color : theme.colors.border,
                backgroundColor: active ? theme.colors.surface2 : "transparent",
                opacity: past || active ? 1 : 0.55,
              }}
            >
              {past ? <Icon name="Check" size={11} color={color} /> : <Dot color={color} />}
              <Text style={{ color: active ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 12, fontWeight: active ? "700" : "500" }}>
                {STAGE_LABEL[stage]}
              </Text>
            </View>
          );
        })}
      </View>
      {perPlan ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
          Plan {planIndex + 1} of {run.plans.length}
        </Text>
      ) : null}
    </View>
  );
}

function Progress({ theme, done, total }: { theme: PluginTheme; done: number; total: number }) {
  const ratio = total > 0 ? done / total : 0;
  return (
    <View style={{ height: 4, borderRadius: 2, backgroundColor: theme.colors.surface2, overflow: "hidden" }}>
      <View style={{ width: `${Math.round(ratio * 100)}%`, height: 4, backgroundColor: theme.colors.statusSuccess }} />
    </View>
  );
}

function PlanRow({ theme, plan, info, current }: { theme: PluginTheme; plan: RunPlan; info: PlanInfo | undefined; current: boolean }) {
  const progress = info?.progress ?? { total: 0, done: 0, doing: 0 };
  const statusTone =
    plan.status === "done" ? theme.colors.statusSuccess : plan.status === "blocked" ? theme.colors.statusDanger : current ? theme.colors.accent : undefined;
  return (
    <Card theme={theme} accent={current ? theme.colors.accent : undefined}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "700" }}>{plan.order}</Text>
        <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }} numberOfLines={2}>
          {info?.title ?? plan.file}
        </Text>
        <Chip theme={theme} label={plan.status} color={statusTone} />
      </View>
      {info && !info.exists ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>Plan file missing: {plan.file}</Text>
      ) : (
        <>
          <Progress theme={theme} done={progress.done} total={progress.total} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            {progress.done}/{progress.total} criteria
            {progress.doing > 0 ? `, ${progress.doing} in progress` : ""}
            {info?.revision ? ` · rev ${info.revision}` : ""}
            {plan.approval ? ` · ${plan.approval === "self" ? "self-approved" : "approved by you"}` : info?.planStatus === "approved" ? " · approved" : ""}
          </Text>
          {plan.approvalReason ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{plan.approvalReason}</Text> : null}
        </>
      )}
    </Card>
  );
}

function agentStatus(theme: PluginTheme, agent: AgentSnapshot | null | undefined, loading: boolean): { label: string; color: string } {
  if (loading) return { label: "…", color: theme.colors.foregroundMuted };
  if (!agent) return { label: "Not found", color: theme.colors.foregroundMuted };
  if (agent.archivedAt) return { label: "Archived", color: theme.colors.foregroundMuted };
  if (agent.pendingPermissions.length > 0) return { label: "Needs permission", color: theme.colors.statusWarning };
  if (agent.status === "error") return { label: "Error", color: theme.colors.statusDanger };
  if (agent.status === "running" || agent.status === "initializing") return { label: "Working", color: theme.colors.accent };
  if (agent.status === "closed") return { label: "Closed", color: theme.colors.foregroundMuted };
  return { label: "Finished", color: theme.colors.statusSuccess };
}

function AgentRows({ theme, agents, navigation }: { theme: PluginTheme; agents: RunAgent[]; navigation: Navigation }) {
  const paseo = usePaseo();
  const snapshots = useQueries({
    queries: agents.map((agent) => ({
      queryKey: ["factory-panel", "agent", agent.agentId],
      queryFn: async () => (await paseo.agents.ref(agent.agentId).refresh())?.agent ?? null,
      refetchInterval: (query: { state: { data?: AgentSnapshot | null } }) => (query.state.data?.archivedAt ? false : AGENT_POLL_MS),
      placeholderData: keepPreviousData,
    })),
  });
  return (
    <View style={{ gap: 6 }}>
      {agents.map((agent, index) => {
        const snapshot = snapshots[index];
        const status = agentStatus(theme, snapshot?.data, snapshot?.isPending ?? true);
        const model = snapshot?.data ? [snapshot.data.provider, snapshot.data.model].filter(Boolean).join("/") : null;
        const openable = Boolean(navigation && snapshot?.data);
        return (
          <Pressable
            key={`${agent.agentId}-${index}`}
            disabled={!openable}
            accessibilityRole="button"
            accessibilityLabel={`Open ${ROLE_LABEL[agent.role]}`}
            onPress={() => navigation?.openAgent({ agentId: agent.agentId })}
          >
            <Card theme={theme}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
                  {ROLE_LABEL[agent.role]}
                  {agent.round > 1 ? ` · round ${agent.round}` : ""}
                </Text>
                <Chip theme={theme} label={status.label} color={status.color} />
                {openable ? <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} /> : null}
              </View>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                {[agent.profile, model, agent.plan].filter(Boolean).join(" · ")}
              </Text>
            </Card>
          </Pressable>
        );
      })}
    </View>
  );
}

function reviewKind(review: ReviewInfo): string {
  // The reviewer field first: the file name starts with the run slug, which may contain either word.
  const reviewer = (review.reviewer ?? "").toLowerCase();
  if (reviewer.startsWith("blind")) return "Blind";
  if (reviewer.startsWith("verif")) return "Verify";
  if (/-blind(-\d+)?\.json$/.test(review.name)) return "Blind";
  if (/-verify(-\d+)?\.json$/.test(review.name)) return "Verify";
  return review.title ?? review.name;
}

function ReviewRow({ theme, review }: { theme: PluginTheme; review: ReviewInfo }) {
  const round = review.name.match(/-(\d+)\.json$/)?.[1];
  const verdictColor =
    review.verdict === "approve" ? theme.colors.statusSuccess : review.verdict === "changes-requested" ? theme.colors.statusDanger : theme.colors.foregroundMuted;
  return (
    <Card theme={theme}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }}>
          {reviewKind(review)}
          {round ? ` · round ${round}` : ""}
        </Text>
        {!review.exists ? (
          <Chip theme={theme} label="Writing…" color={theme.colors.accent} />
        ) : !review.valid ? (
          <Chip theme={theme} label="Invalid file" color={theme.colors.statusDanger} />
        ) : review.verdict ? (
          <Chip theme={theme} label={review.verdict} color={verdictColor} />
        ) : null}
      </View>
      {review.exists && review.valid ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          <Count theme={theme} color={theme.colors.statusDanger} label="blocking" value={review.counts.blocking} />
          <Count theme={theme} color={theme.colors.statusWarning} label="should fix" value={review.counts["should-fix"]} />
          <Count theme={theme} color={theme.colors.foregroundMuted} label="nits" value={review.counts.nit} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
            → {review.fixed} fixed, {review.wontFix} won't fix, {review.open} open
          </Text>
        </View>
      ) : null}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }} numberOfLines={1}>
        {review.name}
      </Text>
    </Card>
  );
}

function Count({ theme, color, label, value }: { theme: PluginTheme; color: string; label: string; value: number }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, opacity: value > 0 ? 1 : 0.5 }}>
      <Dot color={color} />
      <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
        {value} {label}
      </Text>
    </View>
  );
}

function CommitRows({ theme, commits, mono }: { theme: PluginTheme; commits: Commit[]; mono: string }) {
  return (
    <View style={{ gap: 4 }}>
      {commits.map((commit) => (
        <View key={commit.sha} style={{ flexDirection: "row", gap: 8, alignItems: "baseline" }}>
          <Text style={{ color: theme.colors.accent, fontSize: 12, fontFamily: mono }} selectable>
            {commit.short}
          </Text>
          <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 12.5 }} numberOfLines={2} selectable>
            {commit.subject}
          </Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{ago(commit.at)}</Text>
        </View>
      ))}
    </View>
  );
}

function RunTabs({
  theme,
  runs,
  selected,
  onSelect,
}: {
  theme: PluginTheme;
  runs: { name: string; title: string; status: RunStatus | null; openEscalations: number }[];
  selected: string;
  onSelect(name: string): void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {runs.map((run) => {
        const active = run.name === selected;
        return (
          <Pressable
            key={run.name}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(run.name)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: active ? theme.colors.accent : theme.colors.border,
              backgroundColor: active ? theme.colors.surface2 : "transparent",
            }}
          >
            <Dot color={statusColor(theme, run.status)} />
            <Text style={{ color: active ? theme.colors.foreground : theme.colors.foregroundMuted, fontSize: 12, fontWeight: "600" }} numberOfLines={1}>
              {run.title}
            </Text>
            {run.openEscalations > 0 ? <Text style={{ color: theme.colors.statusWarning, fontSize: 12, fontWeight: "700" }}>{run.openEscalations}</Text> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function Muted({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  return <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 }}>{children}</Text>;
}

export function monoFont(platform: PluginWorkspacePanelProps["layout"]["platform"]): string {
  if (platform === "ios") return "Menlo";
  if (platform === "android") return "monospace";
  return "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
}

export const CONTENT_STYLE = { padding: 14, gap: 18 };

export interface RunDetailProps {
  theme: PluginTheme;
  layout: PluginWorkspacePanelProps["layout"];
  directory: string;
  runName: string;
  navigation: Navigation;
  /** `runName` is a folder in the repository's factory archive. */
  archived?: boolean;
}

/** Everything about one run. The caller provides the scroll container; mount it with `key={runName}`. */
export function RunDetail({ theme, layout, directory, runName, navigation, archived = false }: RunDetailProps) {
  const readRun = useRpc(readRunRpc);
  const [showFullLog, setShowFullLog] = useState(false);
  const mono = monoFont(layout.platform);

  // Polled rather than keyed on mtime: commits and plan progress change without the run file changing.
  const runQuery = useQuery({
    queryKey: ["factory-panel", "run", directory, runName, archived],
    queryFn: () => readRun({ directory, name: runName, archived }),
    refetchInterval: archived ? false : POLL_MS,
  });
  const data = runQuery.data ?? null;
  const run = data?.run ?? null;

  const planInfo = new Map((data?.plans ?? []).map((plan) => [plan.file, plan]));
  const openEscalations = run?.escalations.filter((escalation) => escalation.status === "open") ?? [];
  const answered = run?.escalations.filter((escalation) => escalation.status === "answered") ?? [];
  const log = [...(run?.log ?? [])].reverse();
  const visibleLog = showFullLog ? log : log.slice(0, LOG_PREVIEW);

  return (
    <>
      {runQuery.isPending ? <Muted theme={theme}>Loading…</Muted> : null}
      {runQuery.isError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{runQuery.error instanceof Error ? runQuery.error.message : "Could not read the run."}</Text>
      ) : null}

      {data && data.problems.length > 0 ? (
        <Card theme={theme} accent={theme.colors.statusDanger}>
          <Text style={{ color: theme.colors.statusDanger, fontSize: 12, fontWeight: "700" }}>Problems in {runName}</Text>
          {data.problems.map((problem, index) => (
            <Text key={index} style={{ color: theme.colors.foregroundMuted, fontSize: 12, fontFamily: mono }}>
              {problem}
            </Text>
          ))}
        </Card>
      ) : null}

      {run ? (
        <>
          <View style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: 17, fontWeight: "700" }}>{run.title}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              <Chip theme={theme} label={STATUS_LABEL[run.status]} color={statusColor(theme, run.status)} />
              {run.branch ? <Chip theme={theme} label={run.branch} /> : null}
              {run.updatedAt ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>updated {ago(run.updatedAt)}</Text> : null}
            </View>
            {run.request ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19 }} numberOfLines={4} selectable>
                {run.request}
              </Text>
            ) : null}
          </View>

          <StageRail theme={theme} run={run} />

          {openEscalations.length > 0 ? (
            <Section theme={theme} title="Needs your decision" count={openEscalations.length}>
              {openEscalations.map((escalation) => (
                <Card key={escalation.id} theme={theme} accent={theme.colors.statusWarning}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 13, fontWeight: "600" }} selectable>
                    {escalation.id}
                    {escalation.ref ? ` (${escalation.ref})` : ""}: {escalation.question}
                  </Text>
                  {escalation.options.map((option, index) => (
                    <Text key={index} style={{ color: theme.colors.foregroundMuted, fontSize: 12.5 }} selectable>
                      {index + 1}. {option}
                    </Text>
                  ))}
                  {escalation.recommendation ? (
                    <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }} selectable>
                      Recommended: {escalation.recommendation}
                    </Text>
                  ) : null}
                </Card>
              ))}
              <Muted theme={theme}>Answer in the agent's chat.</Muted>
            </Section>
          ) : null}

          {run.plans.length > 0 ? (
            <Section theme={theme} title="Plans" count={run.plans.length}>
              {run.plans.map((plan) => (
                <PlanRow key={plan.file} theme={theme} plan={plan} info={planInfo.get(plan.file)} current={plan.file === run.currentPlan && run.stage !== "done"} />
              ))}
              {data?.critique ? (
                <Muted theme={theme}>
                  Plan critique: {data.critique.points} {data.critique.points === 1 ? "point" : "points"}
                  {data.critique.verdict ? `, ${data.critique.verdict}` : ""}
                </Muted>
              ) : null}
            </Section>
          ) : null}

          {run.agents.length > 0 ? (
            <Section theme={theme} title="Agents" count={run.agents.length}>
              <AgentRows theme={theme} agents={run.agents} navigation={navigation} />
            </Section>
          ) : null}

          {data && data.reviews.length > 0 ? (
            <Section theme={theme} title="Reviews" count={data.reviews.length}>
              {data.reviews.map((review) => (
                <ReviewRow key={review.name} theme={theme} review={review} />
              ))}
              <Muted theme={theme}>Findings and their resolutions are in the Review panel.</Muted>
            </Section>
          ) : null}

          <Section theme={theme} title="Commits" count={data?.commits.length ?? 0}>
            {data?.commitsError ? <Text style={{ color: theme.colors.statusDanger, fontSize: 12 }}>{data.commitsError}</Text> : null}
            {data && data.commits.length > 0 ? <CommitRows theme={theme} commits={data.commits} mono={mono} /> : !data?.commitsError ? <Muted theme={theme}>No commits yet.</Muted> : null}
            {data?.uncommitted ? (
              <Muted theme={theme}>
                {data.uncommitted} uncommitted {data.uncommitted === 1 ? "change" : "changes"} in the working tree
              </Muted>
            ) : null}
          </Section>

          {run.decisions.length > 0 || answered.length > 0 ? (
            <Section theme={theme} title="Decisions" count={run.decisions.length + answered.length}>
              {answered.map((escalation) => (
                <View key={escalation.id} style={{ gap: 2 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }} selectable>
                    <Text style={{ fontWeight: "700" }}>You</Text> · {escalation.question}
                  </Text>
                  {escalation.answer ? <Muted theme={theme}>→ {escalation.answer}</Muted> : null}
                </View>
              ))}
              {run.decisions.map((decision, index) => (
                <View key={index} style={{ gap: 2 }}>
                  <Text style={{ color: theme.colors.foreground, fontSize: 12.5 }} selectable>
                    <Text style={{ fontWeight: "700" }}>Agent</Text>
                    {decision.ref ? ` · ${decision.ref}` : ""} · {decision.text}
                  </Text>
                  {decision.reason ? <Muted theme={theme}>{decision.reason}</Muted> : null}
                </View>
              ))}
            </Section>
          ) : null}

          {log.length > 0 ? (
            <Section theme={theme} title="Log" count={log.length}>
              {visibleLog.map((entry, index) => (
                <View key={index} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Dot color={toneColor(theme, entry.tone)} />
                  <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: 12.5 }} selectable>
                    {entry.text}
                  </Text>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>{ago(entry.at)}</Text>
                </View>
              ))}
              {log.length > LOG_PREVIEW ? (
                <Pressable accessibilityRole="button" onPress={() => setShowFullLog((value) => !value)}>
                  <Text style={{ color: theme.colors.accent, fontSize: 12.5 }}>{showFullLog ? "Show less" : `Show all ${log.length}`}</Text>
                </Pressable>
              ) : null}
            </Section>
          ) : null}
        </>
      ) : null}
    </>
  );
}

export function FactoryPanel({ theme, layout, workspaceId, navigation }: PluginWorkspacePanelProps) {
  const directory = useWorkspace(workspaceId, (workspace) => workspace.directory);
  const listRuns = useRpc(listRunsRpc);
  const [chosen, setChosen] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["factory-panel", "runs", directory],
    queryFn: () => listRuns({ directory: directory ?? "" }),
    enabled: Boolean(directory),
    refetchInterval: POLL_MS,
    placeholderData: keepPreviousData,
  });
  const runs = listQuery.data?.runs ?? [];
  const summary = runs.find((run) => run.name === chosen) ?? runs[0] ?? null;

  if (!directory || listQuery.isPending) {
    return (
      <View style={CONTENT_STYLE}>
        <Muted theme={theme}>Loading…</Muted>
      </View>
    );
  }
  if (listQuery.isError) {
    return (
      <View style={CONTENT_STYLE}>
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{listQuery.error instanceof Error ? listQuery.error.message : "Could not list runs."}</Text>
      </View>
    );
  }
  if (!summary) {
    return (
      <View style={CONTENT_STYLE}>
        <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "700" }}>No factory runs</Text>
        <Muted theme={theme}>
          Start one with /paseo-factory followed by a task, idea, or bug. The run shows up here as soon as the agent writes .paseo/factory/.
        </Muted>
      </View>
    );
  }

  return (
    <ScrollView contentContainerStyle={CONTENT_STYLE}>
      {runs.length > 1 ? <RunTabs theme={theme} runs={runs} selected={summary.name} onSelect={setChosen} /> : null}
      <RunDetail key={summary.name} theme={theme} layout={layout} directory={directory} runName={summary.name} navigation={navigation} />
    </ScrollView>
  );
}
