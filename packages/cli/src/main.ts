#!/usr/bin/env bun

import { Command } from "commander";
import { resolveServer } from "./lib/config.js";
import { registerNodesCommands } from "./commands/nodes.js";
import { createAgentsCommand } from "./commands/agents.js";
import { registerStatusCommand } from "./commands/status.js";
import { registerWatchCommand } from "./commands/watch.js";
import { registerAttachCommand } from "./commands/attach.js";

const program = new Command();

program
  .name("swarm")
  .description("CLI for managing agent-swarm clusters")
  .version("0.1.0")
  .option("--server <url>", "Server address (default: http://localhost:8081 or SWARM_SERVER env)")
  .option("--json", "Output in JSON format");

// Store resolved config on the program for subcommands to access
program.hook("preAction", (thisCommand) => {
  const opts = program.opts();
  const config = resolveServer(opts.server);
  // Attach to program for subcommands
  (program as any).__config = config;
  (program as any).__jsonOutput = !!opts.json;
});

// Helper to get config from any command
export function getConfig() {
  return (program as any).__config as ReturnType<typeof resolveServer>;
}

export function isJsonOutput(): boolean {
  return !!(program as any).__jsonOutput;
}

// Register all commands
registerStatusCommand(program);
registerNodesCommands(program);

// Build agents command with watch/attach subcommands
const agents = createAgentsCommand();
registerWatchCommand(agents);
registerAttachCommand(agents);
program.addCommand(agents);

program.parse();
