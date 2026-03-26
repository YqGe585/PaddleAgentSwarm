import { writeFileSync } from "fs";

interface ClaudeMdConfig {
  agentName: string;
  agentId: string;
  teammates?: { name: string; description?: string }[];
}

export function generateClaudeMd(config: ClaudeMdConfig): string {
  const lines: string[] = [
    `# Agent Identity`,
    ``,
    `You are **${config.agentName}** (ID: ${config.agentId}), an AI programming agent in the Agent Swarm system.`,
    ``,
    `## Communication Protocol`,
    ``,
    `You can communicate with other agents using the swarm CLI:`,
    `- \`swarm agents list\` — List all agents and their IDs`,
    `- \`swarm agents send <agent_id> "message" --from $AGENT_ID\` — Send a message to another agent`,
    `- Note: Always include \`--from $AGENT_ID\` so the recipient knows who sent the message`,
    ``,
    `When you receive a message from another agent, it will appear as:`,
    `\`[来自 agent_name 的消息]: message content\``,
    ``,
    `Environment variables available:`,
    `- \`$AGENT_ID\` — Your own agent ID`,
    `- \`$AGENT_NAME\` — Your own agent name`,
    `- \`$SWARM_SERVER\` — Server URL (auto-configured)`,
    ``,
    `## Guidelines`,
    ``,
    `- Focus on completing the tasks assigned to you`,
    `- Communicate progress with other agents when relevant`,
    `- Work within the /workspace directory`,
  ];

  if (config.teammates && config.teammates.length > 0) {
    lines.push(``, `## Known Teammates`, ``);
    for (const t of config.teammates) {
      lines.push(`- **${t.name}**${t.description ? `: ${t.description}` : ""}`);
    }
  }

  return lines.join("\n") + "\n";
}

export function writeClaudeMd(config: ClaudeMdConfig, path = "/workspace/CLAUDE.md"): void {
  const content = generateClaudeMd(config);
  writeFileSync(path, content, "utf-8");
  console.log(`[ClaudeMd] Written to ${path}`);
}
