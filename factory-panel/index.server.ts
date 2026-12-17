import type { PluginServerContext } from "@getpaseo/plugin/server";
import { listArchive, listRuns, readRun } from "./server/runs";
import { listArchiveRpc, listRunsRpc, readRunRpc } from "./shared/contracts";

export default function contribute(server: PluginServerContext) {
  server.handle(listRunsRpc, listRuns);
  server.handle(readRunRpc, readRun);
  server.handle(listArchiveRpc, listArchive);
  return () => {};
}
