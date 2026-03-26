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
    `You can communicate with other agents using @mentions:`,
    `- \`@agent_name: your message\` — Send a message to a specific agent`,
    `- \`@all: your message\` — Broadcast a message to all agents`,
    `- \`@server: task_done optional summary\` — Report task completion`,
    ``,
    `When you receive a message from another agent, it will appear as:`,
    `\`[来自 agent_name 的消息]: message content\``,
    ``,
    `## Guidelines`,
    ``,
    `- Focus on completing the tasks assigned to you`,
    `- Communicate progress with other agents when relevant`,
    `- Report task completion using \`@server: task_done\``,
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
