import type { Command } from "commander";
import { ApiClient } from "../lib/api-client.js";
import { getConfig, isJsonOutput } from "../main.js";
import { statusIcon } from "../lib/format.js";

const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";
const DIM = "\x1b[2m";

export function registerStatusCommand(program: Command) {
  program
    .command("status")
    .description("Fleet overview (nodes + agents summary)")
    .action(async () => {
      const client = new ApiClient(getConfig().httpUrl);
      const [nodes, agents] = await Promise.all([
        client.listNodes(),
        client.listAgents(),
      ]);

      if (isJsonOutput()) {
        console.log(JSON.stringify({ nodes, agents }, null, 2));
        return;
      }

      // Nodes summary
      const onlineNodes = nodes.filter((n) => n.status === "online").length;
      console.log(`${BOLD}Nodes${RESET}  ${onlineNodes}/${nodes.length} online`);
      for (const n of nodes) {
        console.log(`  ${statusIcon(n.status)}  ${n.name} ${DIM}(${n.id.slice(0, 8)})${RESET}`);
      }

      console.log();

      // Agents summary
      const byStatus: Record<string, number> = {};
      for (const a of agents) {
        byStatus[a.status] = (byStatus[a.status] || 0) + 1;
      }
      const summary = Object.entries(byStatus)
        .map(([s, c]) => `${c} ${s}`)
        .join(", ");
      console.log(`${BOLD}Agents${RESET}  ${agents.length} total${summary ? ` (${summary})` : ""}`);
      for (const a of agents) {
        console.log(`  ${statusIcon(a.status)}  ${a.name} ${DIM}(${a.id.slice(0, 8)})${RESET}`);
      }
    });
}
