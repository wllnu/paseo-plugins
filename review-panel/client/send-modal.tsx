import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/react-native";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Finding } from "../shared/contracts";
import type { FindingStatus } from "../shared/findings";
import { CommentInput, monoFont, severityColor, type Platform } from "./ui";

const AGENTS_POLL_MS = 3000;
const NEW_AGENT = "new";

export type SendTarget =
  | { kind: "agent"; agentId: string; title: string }
  | { kind: "new"; provider: string; model: string };

export interface PanelAgent {
  id: string;
  title: string;
  status: string;
  provider: string;
  model: string | null;
}

interface TargetAgent {
  id: string;
  title: string;
  status: string;
  provider: string | null;
  model: string | null;
}

export interface SendModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  theme: PluginTheme;
  platform: Platform;
  findings: readonly Finding[];
  /** Key of the review's selection and comments. */
  reviewKey: string;
  statuses: ReadonlyMap<string, FindingStatus>;
  workspaceId: string;
  directory: string;
  /** The agent the panel sits beside; the default target. */
  panelAgent: PanelAgent | null;
  busy: boolean;
  onSend(note: string, target: SendTarget): Promise<void>;
}

export function SendModal({
  open,
  onOpenChange,
  theme,
  platform,
  findings,
  reviewKey,
  statuses,
  workspaceId,
  directory,
  panelAgent,
  busy,
  onSend,
}: SendModalProps) {
  const paseo = usePaseo();
  const [note, setNote] = useState("");
  // null means "use the default", so the choice follows agents and providers as they load.
  const [choice, setChoice] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setNote("");
    setChoice(null);
    setProvider(null);
    setModel(null);
  }, [open]);

  // lazy: polls the agent directory (capped at 200 agents) while the dialog is open.
  // Upgrade path: agents.list({ subscribe: {} }) and apply agent_update messages.
  const agentsQuery = useQuery({
    queryKey: ["review-panel", "agents"],
    queryFn: () =>
      paseo.agents.list({
        filter: { includeArchived: false },
        sort: [{ key: "created_at", direction: "desc" }],
        page: { limit: 200 },
      }),
    enabled: open,
    refetchInterval: AGENTS_POLL_MS,
  });
  const agents = useMemo<TargetAgent[]>(() => {
    const others = (agentsQuery.data?.entries ?? [])
      .map((entry) => entry.agent)
      .filter((agent) => agent.workspaceId === workspaceId && agent.status !== "closed" && agent.id !== panelAgent?.id)
      .map((agent) => ({
        id: agent.id,
        title: agent.title || "Untitled agent",
        status: agent.status,
        provider: agent.provider,
        model: agent.model,
      }));
    return panelAgent && panelAgent.status !== "closed" ? [panelAgent, ...others] : others;
  }, [agentsQuery.data, workspaceId, panelAgent]);

  const effectiveChoice = choice === NEW_AGENT || agents.some((agent) => agent.id === choice) ? choice : (agents[0]?.id ?? NEW_AGENT);
  const chosenAgent = agents.find((agent) => agent.id === effectiveChoice) ?? null;

  const providersQuery = useQuery({
    queryKey: ["review-panel", "providers", directory],
    queryFn: () => paseo.providers.snapshot({ cwd: directory }),
    // Also loaded for existing agents so their rows can show the model's label instead of its id.
    enabled: open,
    refetchInterval: (query) =>
      query.state.data?.entries.some((entry) => entry.enabled && entry.status === "loading") ? AGENTS_POLL_MS : false,
  });
  const providers = useMemo(
    () =>
      (providersQuery.data?.entries ?? [])
        .filter((entry) => entry.enabled && entry.status === "ready")
        .map((entry) => ({
          id: entry.provider,
          label: entry.label || entry.provider,
          models: (entry.models ?? []).filter((candidate) => candidate.isSelectable !== false),
        }))
        .filter((entry) => entry.models.length > 0),
    [providersQuery.data],
  );
  function modelLabel(agent: TargetAgent): string | null {
    if (!agent.model) return null;
    const entry = providersQuery.data?.entries.find((candidate) => candidate.provider === agent.provider);
    return entry?.models?.find((candidate) => candidate.id === agent.model)?.label ?? agent.model;
  }
  const chosenProvider =
    providers.find((entry) => entry.id === (provider ?? panelAgent?.provider)) ?? providers[0] ?? null;
  const models = chosenProvider?.models ?? [];
  const preferredModel = model ?? (chosenProvider?.id === panelAgent?.provider ? panelAgent?.model : null);
  const chosenModel =
    models.find((candidate) => candidate.id === preferredModel) ?? models.find((candidate) => candidate.isDefault) ?? models[0] ?? null;

  const target: SendTarget | null = chosenAgent
    ? { kind: "agent", agentId: chosenAgent.id, title: chosenAgent.title }
    : effectiveChoice === NEW_AGENT && chosenProvider && chosenModel
      ? { kind: "new", provider: chosenProvider.id, model: chosenModel.id }
      : null;

  const styles = useMemo(
    () => ({
      list: { gap: 10 },
      entry: { gap: 4 },
      item: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8 },
      dot: { width: 7, height: 7, borderRadius: 4 },
      id: { color: theme.colors.foregroundMuted, fontSize: 12, fontWeight: "700" as const, fontFamily: monoFont(platform), minWidth: 26 },
      title: { flex: 1, color: theme.colors.foreground, fontSize: 13 },
      notice: {
        flexDirection: "row" as const,
        gap: 8,
        padding: 10,
        borderRadius: 8,
        borderLeftWidth: 3,
        borderLeftColor: theme.colors.statusWarning,
        backgroundColor: theme.colors.surface2,
      },
      noticeText: { flex: 1, color: theme.colors.foreground, fontSize: 12, lineHeight: 17 },
      section: { gap: 6 },
      label: { color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "700" as const, textTransform: "uppercase" as const },
      options: { borderRadius: 8, borderWidth: 1, borderColor: theme.colors.border, overflow: "hidden" as const },
      option: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        paddingVertical: 8,
        paddingHorizontal: 10,
        backgroundColor: theme.colors.surface1,
      },
      optionDivider: { borderTopWidth: 1, borderTopColor: theme.colors.border },
      optionActive: { backgroundColor: theme.colors.surface2 },
      optionTitle: { flex: 1, color: theme.colors.foreground, fontSize: 13 },
      optionMeta: { color: theme.colors.foregroundMuted, fontSize: 12 },
      chips: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 6 },
      chip: {
        paddingVertical: 4,
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      chipActive: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
      chipText: { color: theme.colors.foreground, fontSize: 12, fontWeight: "600" as const },
      chipTextActive: { color: theme.colors.accentForeground },
      hint: { color: theme.colors.foregroundMuted, fontSize: 12 },
      input: {
        minHeight: 80,
        padding: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
        color: theme.colors.foreground,
        fontSize: 14,
        lineHeight: 20,
        textAlignVertical: "top" as const,
      },
      actions: { flexDirection: "row" as const, justifyContent: "flex-end" as const, gap: 8 },
      secondary: {
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      secondaryText: { color: theme.colors.foreground, fontWeight: "600" as const },
      primary: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 8,
        backgroundColor: theme.colors.accent,
      },
      primaryDisabled: { opacity: 0.5 },
      primaryText: { color: theme.colors.accentForeground, fontWeight: "600" as const },
    }),
    [theme, platform],
  );

  const resent = findings.filter((finding) => statuses.get(finding.id) !== "open").map((finding) => finding.id);
  const canSend = findings.length > 0 && target !== null && !busy;
  const sendLabel = target?.kind === "agent" ? `Send to ${target.title}` : "Start new agent";

  async function send() {
    if (!canSend || !target) return;
    await onSend(note, target);
  }

  function statusColor(status: string): string {
    if (status === "running") return theme.colors.statusWarning;
    if (status === "error") return theme.colors.statusDanger;
    if (status === "idle") return theme.colors.statusSuccess;
    return theme.colors.border;
  }

  function renderOption(id: string, title: string, meta: string, dotColor: string | null, index: number) {
    const active = id === effectiveChoice;
    return (
      <Pressable
        key={id}
        accessibilityRole="radio"
        accessibilityState={{ checked: active }}
        accessibilityLabel={`${title}, ${meta}`}
        style={[styles.option, index > 0 ? styles.optionDivider : null, active ? styles.optionActive : null]}
        onPress={() => setChoice(id)}
      >
        <Icon name={active ? "CircleDot" : "Circle"} size={15} color={active ? theme.colors.accent : theme.colors.foregroundMuted} />
        {dotColor ? <View style={[styles.dot, { backgroundColor: dotColor }]} /> : null}
        <Text style={styles.optionTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.optionMeta}>{meta}</Text>
      </Pressable>
    );
  }

  function renderChips<T extends { id: string; label: string }>(items: readonly T[], activeId: string | undefined, onPick: (id: string) => void) {
    return (
      <View style={styles.chips}>
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <Pressable
              key={item.id}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              style={[styles.chip, active ? styles.chipActive : null]}
              onPress={() => onPick(item.id)}
            >
              <Text style={[styles.chipText, active ? styles.chipTextActive : null]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>
    );
  }

  return (
    <Modal
      title={findings.length === 1 ? "Send 1 finding for fixing" : `Send ${findings.length} findings for fixing`}
      icon={<Icon name="Send" size={18} color={theme.colors.foreground} />}
      open={open}
      onOpenChange={onOpenChange}
    >
      <Modal.Content>
        <View style={styles.section}>
          <Text style={styles.label}>Send to</Text>
          <View style={styles.options} accessibilityRole="radiogroup">
            {agents.map((agent, index) =>
              renderOption(
                agent.id,
                agent.title,
                [agent.status, modelLabel(agent), agent.id === panelAgent?.id ? "this panel" : null].filter(Boolean).join(" · "),
                statusColor(agent.status),
                index,
              ),
            )}
            {renderOption(NEW_AGENT, "New agent", "starts a new thread", null, agents.length)}
          </View>
          {agentsQuery.isError ? <Text style={styles.hint}>Could not list the other agents in this workspace.</Text> : null}
        </View>
        {effectiveChoice === NEW_AGENT ? (
          <View style={styles.section}>
            {providersQuery.isError ? (
              <Text style={styles.hint}>Could not load providers.</Text>
            ) : !providersQuery.data ? (
              <Text style={styles.hint}>Loading providers…</Text>
            ) : providers.length === 0 ? (
              <Text style={styles.hint}>No provider is ready to start an agent.</Text>
            ) : (
              <>
                <Text style={styles.label}>Provider</Text>
                {renderChips(providers, chosenProvider?.id, (id) => {
                  setProvider(id);
                  setModel(null);
                })}
                <Text style={styles.label}>Model</Text>
                {renderChips(models, chosenModel?.id, setModel)}
              </>
            )}
          </View>
        ) : null}
        <View style={styles.list}>
          {findings.map((finding) => (
            <View key={finding.id} style={styles.entry}>
              <View style={styles.item}>
                <View style={[styles.dot, { backgroundColor: severityColor(theme, finding.severity) }]} />
                <Text style={styles.id}>{finding.id}</Text>
                <Text style={styles.title} numberOfLines={1}>
                  {finding.title}
                </Text>
              </View>
              <View style={{ marginLeft: 15 }}>
                <CommentInput theme={theme} reviewKey={reviewKey} findingId={finding.id} />
              </View>
            </View>
          ))}
        </View>
        {chosenAgent?.status === "running" ? (
          <View style={styles.notice}>
            <Icon name="TriangleAlert" size={15} color={theme.colors.statusWarning} />
            <Text style={styles.noticeText}>{chosenAgent.title} is working right now. Sending interrupts its current turn.</Text>
          </View>
        ) : null}
        {resent.length > 0 ? (
          <View style={styles.notice}>
            <Icon name="CircleAlert" size={15} color={theme.colors.statusWarning} />
            <Text style={styles.noticeText}>
              {resent.join(", ")} {resent.length === 1 ? "was" : "were"} already sent or resolved and will be sent again.
            </Text>
          </View>
        ) : null}
        <TextInput
          value={note}
          onChangeText={setNote}
          multiline
          placeholder="Optional note for the agent, e.g. “keep the public API unchanged”"
          placeholderTextColor={theme.colors.foregroundMuted}
          style={styles.input}
          accessibilityLabel="Note for the agent"
        />
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" style={styles.secondary} onPress={() => onOpenChange(false)}>
            <Text style={styles.secondaryText}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={sendLabel}
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            style={[styles.primary, canSend ? null : styles.primaryDisabled]}
            onPress={() => void send()}
          >
            <Icon name="Send" size={15} color={theme.colors.accentForeground} />
            <Text style={styles.primaryText}>{busy ? "Sending…" : sendLabel}</Text>
          </Pressable>
        </View>
      </Modal.Content>
    </Modal>
  );
}
