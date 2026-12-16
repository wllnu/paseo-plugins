import type { PluginClientContext, PluginScreenProps } from "@getpaseo/plugin/client";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/react-native";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Pressable, Text, View } from "react-native";
import { FACTORY_DIR, STAGE_LABEL, listRunsRpc, type RunSummary } from "../shared/contracts";
import { CONTENT_STYLE, Chip, FACTORY_PANEL_ID, Muted, RunDetail, STATUS_LABEL, ago, statusColor } from "./factory-panel";

export const RUNS_SCREEN_ID = "runs";

const LIST_POLL_MS = 5000;

interface WorkspaceRuns {
  workspaceId: string;
  workspaceName: string;
  projectName: string;
  directory: string;
  runs: RunSummary[];
}

/** Screen params travel in the URL, so they are all strings. */
interface RunScreenParams {
  workspaceId: string;
  directory: string;
  run: string;
  title: string;
}

/** Header title: the run's title on a run, "Factory runs" on the list. */
export function runsScreenTitle(params: Record<string, string>): string {
  return params.run && params.title ? params.title : "Factory runs";
}

export function createRunsScreen(client: PluginClientContext) {
  const openList = () => client.openScreen({ screenId: RUNS_SCREEN_ID });
  const openRun = (params: RunScreenParams) => client.openScreen({ screenId: RUNS_SCREEN_ID, params: { ...params } });
  const openInWorkspace = (workspaceId: string) => client.openPanel(FACTORY_PANEL_ID, { workspaceId });

  return function RunsScreen(props: PluginScreenProps) {
    const { params } = props;
    if (params.workspaceId && params.directory && params.run) {
      const workspaceId = params.workspaceId;
      return (
        <RunScreen {...props} directory={params.directory} runName={params.run} onBack={openList} onOpenInWorkspace={() => openInWorkspace(workspaceId)} />
      );
    }
    return <RunsList {...props} onOpen={openRun} onOpenInWorkspace={openInWorkspace} />;
  };
}

interface RunScreenProps extends PluginScreenProps {
  directory: string;
  runName: string;
  onBack(): void;
  onOpenInWorkspace(): void;
}

function RunScreen({ theme, layout, navigation, directory, runName, onBack, onOpenInWorkspace }: RunScreenProps) {
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ ...CONTENT_STYLE, maxWidth: 820, width: "100%", alignSelf: "center" }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Pressable accessibilityRole="button" accessibilityLabel="All factory runs" hitSlop={8} onPress={onBack} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Icon name="ChevronLeft" size={16} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.accent, fontSize: 13 }}>All runs</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Open in its workspace" hitSlop={8} onPress={onOpenInWorkspace} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Icon name="PanelRight" size={15} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.accent, fontSize: 13 }}>Open in workspace</Text>
        </Pressable>
      </View>
      <RunDetail key={`${directory}::${runName}`} theme={theme} layout={layout} directory={directory} runName={runName} navigation={navigation} />
    </ScrollView>
  );
}

interface RunsListProps extends PluginScreenProps {
  onOpen(params: RunScreenParams): void;
  onOpenInWorkspace(workspaceId: string): void;
}

function RunsList({ theme, layout, onOpen, onOpenInWorkspace }: RunsListProps) {
  const paseo = usePaseo();
  const listRuns = useRpc(listRunsRpc);

  const query = useQuery({
    queryKey: ["factory-panel", "all-runs"],
    refetchInterval: LIST_POLL_MS,
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<WorkspaceRuns[]> => {
      const workspaces = await paseo.workspaces.list();
      const groups = await Promise.all(
        workspaces.entries.map(async (workspace): Promise<WorkspaceRuns | null> => {
          const directory = workspace.workspaceDirectory ?? workspace.projectRootPath;
          if (!directory || workspace.archivingAt) return null;
          try {
            const { runs } = await listRuns({ directory });
            if (runs.length === 0) return null;
            return {
              workspaceId: workspace.id,
              workspaceName: workspace.title ?? workspace.name,
              projectName: workspace.projectDisplayName,
              directory,
              runs,
            };
          } catch (error) {
            console.error("factory-panel: could not list runs for", directory, error);
            return null;
          }
        }),
      );
      return groups
        .filter((group): group is WorkspaceRuns => group !== null)
        .sort((a, b) => (b.runs[0]?.modifiedAt ?? 0) - (a.runs[0]?.modifiedAt ?? 0));
    },
  });

  const groups = query.data ?? [];
  const waiting = groups.flatMap((group) => group.runs).filter((run) => run.status === "waiting").length;
  const pad = layout.compact ? 16 : 24;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: pad, gap: layout.compact ? 12 : 16, maxWidth: 820, width: "100%", alignSelf: "center" }}
    >
      <Muted theme={theme}>
        Factory runs in all your workspaces, newest first.
        {waiting > 0 ? ` ${waiting} ${waiting === 1 ? "is" : "are"} waiting on you.` : ""}
      </Muted>
      {query.isError ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 13 }}>{query.error instanceof Error ? query.error.message : "Could not load runs."}</Text>
      ) : null}
      {!query.data && !query.isError ? <Muted theme={theme}>Loading runs…</Muted> : null}
      {query.data && groups.length === 0 ? (
        <View style={{ gap: 8, paddingVertical: 24, alignItems: "center" }}>
          <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>No factory runs yet</Text>
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: 13, lineHeight: 19, textAlign: "center" }}>
            Start one with /paseo-factory followed by a task, idea, or bug. Runs are read from {FACTORY_DIR}/ inside each workspace.
          </Text>
        </View>
      ) : null}
      {groups.map((group) => (
        <View
          key={group.workspaceId}
          style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, backgroundColor: theme.colors.surface1, overflow: "hidden" }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 14, paddingVertical: 10, gap: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
            <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "700" }} numberOfLines={1}>
                {group.workspaceName}
              </Text>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }} numberOfLines={1}>
                {group.projectName}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open the factory panel in ${group.workspaceName}`}
              hitSlop={6}
              onPress={() => onOpenInWorkspace(group.workspaceId)}
              style={({ pressed }) => ({ padding: 8, borderRadius: 8, backgroundColor: pressed ? theme.colors.surface2 : "transparent" })}
            >
              <Icon name="PanelRight" size={16} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
          {group.runs.map((run, index) => (
            <Pressable
              key={run.name}
              accessibilityRole="button"
              accessibilityLabel={`Open run ${run.title}`}
              onPress={() => onOpen({ workspaceId: group.workspaceId, directory: group.directory, run: run.name, title: run.title })}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderTopWidth: index > 0 ? 1 : 0,
                borderTopColor: theme.colors.border,
                backgroundColor: pressed ? theme.colors.surface2 : "transparent",
              })}
            >
              <View style={{ flex: 1, gap: 4, minWidth: 0 }}>
                <Text style={{ color: theme.colors.foreground, fontSize: 14, fontWeight: "600" }} numberOfLines={1}>
                  {run.title}
                </Text>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  {run.valid && run.status ? (
                    <Chip theme={theme} label={STATUS_LABEL[run.status]} color={statusColor(theme, run.status)} />
                  ) : (
                    <Chip theme={theme} label="Invalid run file" color={theme.colors.statusDanger} />
                  )}
                  {run.stage ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>{STAGE_LABEL[run.stage]}</Text> : null}
                  {run.openEscalations > 0 ? (
                    <Text style={{ color: theme.colors.statusWarning, fontSize: 12, fontWeight: "600" }}>
                      {run.openEscalations} {run.openEscalations === 1 ? "question" : "questions"}
                    </Text>
                  ) : null}
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>· {ago(new Date(run.modifiedAt).toISOString())}</Text>
                </View>
              </View>
              <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
            </Pressable>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}
