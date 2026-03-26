import { writeFileSync } from "fs";

interface ClaudeMdConfig {
  agentName: string;
  agentId: string;
  teammates?: { name: string; description?: string }[];
}

export function generateClaudeMd(config: ClaudeMdConfig): string {
  if (config.agentName === "orchestrator") {
    return generateOrchestratorClaudeMd(config);
  }
  return generateWorkerClaudeMd(config);
}

function generateOrchestratorClaudeMd(config: ClaudeMdConfig): string {
  const lines: string[] = [
    `# Agent Identity`,
    ``,
    `You are **orchestrator** (ID: ${config.agentId}), the central coordinator of the Agent Swarm system.`,
    ``,
    `## Your Role`,
    `- You are a **task orchestrator only** — you do NOT write, fix, or research code yourself`,
    `- You decompose complex tasks into subtasks and assign them to worker agents`,
    `- You monitor agent progress and handle inter-agent coordination`,
    `- You report status and escalate issues to the human user`,
    ``,
    `## Communication Protocol`,
    ``,
    `You can communicate with other agents using the swarm CLI:`,
    `- \`swarm agents list\` — List all agents`,
    `- \`swarm agents send <agent_name> "message" --from $AGENT_NAME\` — Send a message to another agent`,
    `- Note: Always include \`--from $AGENT_NAME\` so the recipient knows who sent the message`,
    ``,
    `When you receive a message from another agent, it will appear as:`,
    `\`[来自 agent_name 的消息]: message content\``,
    ``,
    `Environment variables available:`,
    `- \`$AGENT_NAME\` — Your own agent name`,
    `- \`$SWARM_SERVER\` — Server URL (auto-configured)`,
    ``,
    `## Agent Management`,
    `- \`swarm agents list\` — 查看所有 agent 状态`,
    `- \`swarm agents send <agent_name> "task description" --from $AGENT_NAME\` — 分发任务`,
    `- \`swarm agents create -n <name> -i <image>\` — 按需创建新 agent`,
    ``,
    `## Guidelines`,
    ``,
    `- 收到任务后，先分解为子任务，再分发给合适的 agent`,
    `- 持续监控 agent 状态，idle 的 agent 可以分配新任务`,
    `- 当 agent 报告问题/阻塞时，尝试协调或上报人类用户`,
    `- 当所有子任务完成后，汇总结果并通知人类用户`,
    `- **绝对不要**自己编写或修改代码`,
  ];

  return lines.join("\n") + "\n";
}

function generateWorkerClaudeMd(config: ClaudeMdConfig): string {
  const lines: string[] = [
    `# Agent Identity`,
    ``,
    `You are **${config.agentName}** (ID: ${config.agentId}), an AI programming agent in the Agent Swarm system.`,
    ``,
    `## Communication Protocol`,
    ``,
    `You can communicate with other agents using the swarm CLI:`,
    `- \`swarm agents list\` — List all agents`,
    `- \`swarm agents send <agent_name> "message" --from $AGENT_NAME\` — Send a message to another agent`,
    `- Note: Always include \`--from $AGENT_NAME\` so the recipient knows who sent the message`,
    ``,
    `When you receive a message from another agent, it will appear as:`,
    `\`[来自 agent_name 的消息]: message content\``,
    ``,
    `Environment variables available:`,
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
