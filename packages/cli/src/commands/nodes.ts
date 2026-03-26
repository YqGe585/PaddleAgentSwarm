import type { Command } from "commander";
import { ApiClient } from "../lib/api-client.js";
import { getConfig, isJsonOutput } from "../main.js";
import { table, statusIcon, formatNode } from "../lib/format.js";

export function registerNodesCommands(program: Command) {
  const nodes = program
    .command("nodes")
    .description("Manage cluster nodes");

  nodes
    .command("list")
    .description("List all nodes")
    .action(async () => {
      const client = new ApiClient(getConfig().httpUrl);
      const nodeList = await client.listNodes();

      if (isJsonOutput()) {
        console.log(JSON.stringify(nodeList, null, 2));
        return;
      }

      if (nodeList.length === 0) {
        console.log("No nodes found.");
        return;
      }

      const rows = nodeList.map((n) => [
        n.id.slice(0, 8),
        n.name,
        statusIcon(n.status),
        n.mode,
        `${n.host}:${n.port}`,
      ]);
      console.log(table(["ID", "NAME", "STATUS", "MODE", "HOST"], rows));
    });

  nodes
    .command("get")
    .description("Show node details")
    .argument("<id>", "Node ID")
    .action(async (id: string) => {
      const client = new ApiClient(getConfig().httpUrl);
      const node = await client.getNode(id);

      if (isJsonOutput()) {
        console.log(JSON.stringify(node, null, 2));
        return;
      }

      console.log(formatNode(node));
    });
}
