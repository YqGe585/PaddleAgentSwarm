import type { Command } from "commander";
import { getConfig } from "../main.js";
import { ApiClient } from "../lib/api-client.js";
import { WsClient } from "../lib/ws-client.js";

const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

const CTRL_C = 0x03;
const CTRL_BACKSLASH = 0x1d; // Ctrl+]

export function registerAttachCommand(agents: Command) {
  agents
    .command("attach")
    .description("Attach to agent with full terminal passthrough (raw mode)")
    .argument("<id>", "Agent ID, name, or short prefix")
    .action(async (id: string) => {
      const config = getConfig();
      const isTTY = !!process.stdin.isTTY;

      // Resolve short ID to full UUID via REST API
      const client = new ApiClient(config.httpUrl);
      const agent = await client.getAgent(id);
      const fullId = agent.id;

      process.stderr.write(`${DIM}Connecting to ${agent.name} (${fullId})...${RESET}\n`);

      let detached = false;

      function detach() {
        if (detached) return;
        detached = true;
        if (isTTY) {
          try { process.stdin.setRawMode(false); } catch {}
        }
        process.stderr.write(`\r\n${DIM}Detached.${RESET}\r\n`);
        ws.unsubscribe(fullId);
        ws.close();
        process.exit(0);
      }

      // Safety: always restore terminal on exit
      process.on("exit", () => {
        if (isTTY) {
          try { process.stdin.setRawMode(false); } catch {}
        }
      });

      const ws = new WsClient(config.wsUrl, {
        onConnected: () => {
          // Send initial terminal size BEFORE subscribing so the PTY
          // adjusts before we receive scrollback replay
          if (isTTY) {
            const rows = process.stdout.rows || 50;
            const cols = process.stdout.columns || 200;
            ws.sendResize(fullId, rows, cols);
          }

          ws.subscribe(fullId);
          process.stderr.write(
            `${DIM}Attached. Ctrl+C or Ctrl+] to detach.${RESET}\n`
          );

          // Enter raw mode AFTER connection is confirmed
          if (isTTY) {
            process.stdin.setRawMode(true);
          }
        },
        onDisconnected: () => {
          process.stderr.write(`\r\n${DIM}Disconnected, reconnecting...${RESET}\r\n`);
        },
      });

      // Output: write agent output directly to stdout (preserving ANSI)
      ws.on((event) => {
        if (event.type === "agent:output" && event.agent_id === fullId) {
          process.stdout.write(event.chunk);
        }
      });

      // stdin: detect Ctrl+C / Ctrl+] in data handler (SIGINT doesn't fire in raw mode)
      process.stdin.on("data", (data: Buffer) => {
        for (let i = 0; i < data.length; i++) {
          if (data[i] === CTRL_C || data[i] === CTRL_BACKSLASH) {
            detach();
            return;
          }
        }
        ws.sendRawInput(fullId, Buffer.from(data).toString("base64"));
      });

      // Handle terminal resize (SIGWINCH)
      if (isTTY) {
        process.on("SIGWINCH", () => {
          const rows = process.stdout.rows || 50;
          const cols = process.stdout.columns || 200;
          ws.sendResize(fullId, rows, cols);
        });
      }

      ws.connect();

      // SIGINT handler for non-TTY case (or if signal somehow arrives)
      process.on("SIGINT", detach);
      process.on("SIGTERM", detach);

      // Keep process alive
      await new Promise(() => {});
    });
}
