import type { PluginTheme } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

const POLL_MS = 3000;
const NEW_AGENT = "new";

export type SendTarget =
  | { kind: "agent"; agentId: string; title: string }
  | { kind: "new"; provider: string; model: string };

export interface PanelAgent {
  id: string;
  title: string;
  status: string;
  provider: string | null;
  model: string | null;
}

interface TargetAgent {
  id: string;
  title: string;
  status: string;
  provider: string | null;
  model: string | null;
}

export interface TargetPickerInput {
  theme: PluginTheme;
  /** Agents and providers load only while the picker is shown. */
  open: boolean;
  workspaceId: string;
  directory: string;
  /** The agent the panel sits beside; the default target. */
  panelAgent: PanelAgent | null;
}

export interface TargetPicker {
  /** null until a target can be resolved, e.g. while providers load for a new agent. */
  target: SendTarget | null;
  /** The chosen existing agent, for warnings such as "busy". */
  chosenAgent: TargetAgent | null;
  view: ReactNode;
}

/** Lets the user send to the panel's agent, another open agent in the workspace, or a new agent with a picked model. */
export function useTargetPicker({ theme, open, workspaceId, directory, panelAgent }: TargetPickerInput): TargetPicker {
  const paseo = usePaseo();
  // null means "use the default", so the choice follows agents and providers as they load.
  const [choice, setChoice] = useState<string | null>(null);
  const [provider, setProvider] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setChoice(null);
    setProvider(null);
    setModel(null);
  }, [open]);

  // lazy: polls the agent directory (capped at 200 agents) while the picker is shown.
  // Upgrade path: agents.list({ subscribe: {} }) and apply agent_update messages.
  const agentsQuery = useQuery({
    queryKey: ["plan-panel", "agents"],
    queryFn: () =>
      paseo.agents.list({
        filter: { includeArchived: false },
        sort: [{ key: "created_at", direction: "desc" }],
        page: { limit: 200 },
      }),
    enabled: open,
    refetchInterval: POLL_MS,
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
    queryKey: ["plan-panel", "providers", directory],
    queryFn: () => paseo.providers.snapshot({ cwd: directory }),
    // Also loaded for existing agents so their rows can show the model's label instead of its id.
    enabled: open,
    refetchInterval: (query) =>
      query.state.data?.entries.some((entry) => entry.enabled && entry.status === "loading") ? POLL_MS : false,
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
  const chosenProvider = providers.find((entry) => entry.id === (provider ?? panelAgent?.provider)) ?? providers[0] ?? null;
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
      dot: { width: 7, height: 7, borderRadius: 4 },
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
    }),
    [theme],
  );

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

  function renderChips(items: readonly { id: string; label: string }[], activeId: string | undefined, onPick: (id: string) => void) {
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

  const view = (
    <>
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
    </>
  );

  return { target, chosenAgent, view };
}
