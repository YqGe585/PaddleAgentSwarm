import type { Node, Agent, Message, AgentStatus } from "@agent-swarm/server/src/shared/types.js";

// --- ANSI colors ---

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const BLUE = "\x1b[34m";
const CYAN = "\x1b[36m";
const GRAY = "\x1b[90m";

// --- Status icons ---

const STATUS_STYLES: Record<string, { icon: string; color: string }> = {
  online:   { icon: "●", color: GREEN },
  offline:  { icon: "○", color: RED },
  starting: { icon: "◐", color: YELLOW },
  idle:     { icon: "●", color: GREEN },
  working:  { icon: "●", color: BLUE },
  error:    { icon: "●", color: RED },
  stopped:  { icon: "○", color: GRAY },
};

export function statusIcon(status: string): string {
  const s = STATUS_STYLES[status] || { icon: "?", color: GRAY };
  return `${s.color}${s.icon}${RESET} ${status}`;
}

// --- Table rendering ---

export function table(headers: string[], rows: string[][]): string {
  const widths = headers.map((h, i) => {
    const max = rows.reduce((m, r) => Math.max(m, stripAnsi(r[i] || "").length), 0);
    return Math.max(stripAnsi(h).length, max);
  });

  const sep = widths.map((w) => "─".repeat(w + 2)).join("┼");
  const headerLine = headers
    .map((h, i) => ` ${BOLD}${padRight(h, widths[i])}${RESET} `)
    .join("│");
  const dataLines = rows.map((r) =>
    r.map((c, i) => ` ${padRight(c, widths[i])} `).join("│")
  );

  return [headerLine, `─${sep}─`, ...dataLines].join("\n");
}

// --- Detail formatting ---

export function formatNode(node: Node): string {
  return [
    `${BOLD}Node: ${node.name}${RESET}`,
    `  ID:         ${node.id}`,
    `  Status:     ${statusIcon(node.status)}`,
    `  Mode:       ${node.mode}`,
    `  Host:       ${node.host}:${node.port}`,
    `  Created:    ${node.created_at}`,
    `  Updated:    ${node.updated_at}`,
  ].join("\n");
}

export function formatAgent(agent: Agent): string {
  return [
    `${BOLD}Agent: ${agent.name}${RESET}`,
    `  ID:           ${agent.id}`,
    `  Status:       ${statusIcon(agent.status)}`,
    `  Node:         ${agent.node_id}`,
    `  Image:        ${agent.image}`,
    `  Container:    ${agent.container_id || DIM + "none" + RESET}`,
    `  Created:      ${agent.created_at}`,
    `  Updated:      ${agent.updated_at}`,
  ].join("\n");
}

export function formatMessage(msg: Message): string {
  const dir = msg.direction === "inbound" ? `${CYAN}←${RESET}` : `${YELLOW}→${RESET}`;
  const ts = msg.created_at;
  return `${GRAY}${ts}${RESET} ${dir} [${msg.msg_type}] ${msg.content}`;
}

// --- Helpers ---

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

function padRight(s: string, width: number): string {
  const visible = stripAnsi(s).length;
  return s + " ".repeat(Math.max(0, width - visible));
}
