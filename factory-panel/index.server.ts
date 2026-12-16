import type { PluginServerContext } from "@getpaseo/plugin/server";
import { listRuns, readRun } from "./server/runs";
import { listRunsRpc, readRunRpc } from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  server.handle(listRunsRpc, listRuns);
  server.handle(readRunRpc, readRun);
  return () => {};
}
