import type { Command } from "commander";
import { getConfig } from "../main.js";
import { ApiClient } from "../lib/api-client.js";
import { WsClient } from "../lib/ws-client.js";
import { statusIcon } from "../lib/format.js";

const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

export function registerWatchCommand(agents: Command) {
  agents
    .command("watch")
    .description("Stream agent output (read-only, like tail -f)")
    .argument("<id>", "Agent ID, name, or short prefix")
    .action(async (id: string) => {
      const config = getConfig();

      // Resolve short ID to full UUID via REST API
      const client = new ApiClient(config.httpUrl);
      const agent = await client.getAgent(id);
      const fullId = agent.id;

      const ws = new WsClient(config.wsUrl, {
        onConnected: () => {
          process.stderr.write(`${DIM}Watching ${agent.name} (${fullId})${RESET}\n`);
          ws.subscribe(fullId);
        },
        onDisconnected: () => {
          process.stderr.write(`${DIM}Disconnected, reconnecting...${RESET}\n`);
        },
      });

      ws.on((event) => {
        if (event.type === "agent:output" && event.agent_id === fullId) {
          process.stdout.write(event.chunk);
        } else if (event.type === "agent:status" && event.agent_id === fullId) {
          process.stderr.write(`${DIM}Status: ${statusIcon(event.status)}${RESET}\n`);
        }
      });

      ws.connect();

      // Graceful shutdown on SIGINT
      const cleanup = () => {
        ws.unsubscribe(fullId);
        ws.close();
        process.exit(0);
      };
      process.on("SIGINT", cleanup);
      process.on("SIGTERM", cleanup);

      // Keep process alive
      await new Promise(() => {});
    });
}
