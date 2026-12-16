import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { FACTORY_PANEL_ID, FactoryPanel } from "./client/factory-panel";
import { RUNS_SCREEN_ID, createRunsScreen, runsScreenTitle } from "./client/runs-screen";

function RunsSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="Factory"
      label="Factory"
      active={currentScreen?.screenId === RUNS_SCREEN_ID}
      onPress={() => openScreen({ screenId: RUNS_SCREEN_ID })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: FACTORY_PANEL_ID,
    title: "Factory",
    icon: "Factory",
    context: "workspace",
    locations: ["workspace", "explorer"],
    Component: FactoryPanel,
  });
  client.addScreen({
    id: RUNS_SCREEN_ID,
    title: runsScreenTitle,
    Component: createRunsScreen(client),
  });
  client.addSidebarHeaderItem({ id: "factory-runs", title: "Factory", Component: RunsSidebarItem });
  client.addCommandCenterItem({
    id: "open-factory",
    title: "Open factory panel",
    icon: "Factory",
    keywords: ["factory", "run", "pipeline", "plan", "review", "commits"],
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel(FACTORY_PANEL_ID);
    },
  });
  client.addCommandCenterItem({
    id: "open-factory-runs",
    title: "Open factory runs",
    icon: "Factory",
    keywords: ["factory", "runs", "all workspaces", "pipeline"],
    context: "global",
    onSelect({ openScreen }) {
      openScreen({ screenId: RUNS_SCREEN_ID });
    },
  });
  client.addSlashCommand({
    name: "factory-panel",
    description: "Open the factory panel for this workspace",
    argumentHint: "",
    context: "workspace",
    onSubmit({ openPanel }) {
      openPanel(FACTORY_PANEL_ID);
    },
  });
  return () => {};
}
