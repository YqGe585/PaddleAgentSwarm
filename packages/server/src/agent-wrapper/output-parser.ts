export interface ParsedLine {
  type: "mention" | "broadcast" | "task_done" | "output";
  target?: string;
  content: string;
  raw: string;
}

const MENTION_REGEX = /^@(\w[\w-]*):\s*(.+)$/;
const BROADCAST_REGEX = /^@all:\s*(.+)$/;
const TASK_DONE_REGEX = /^@server:\s*task_done\b(.*)$/;

export function parseLine(line: string): ParsedLine {
  const trimmed = line.trim();

  // @all: broadcast
  const broadcastMatch = trimmed.match(BROADCAST_REGEX);
  if (broadcastMatch) {
    return {
      type: "broadcast",
      content: broadcastMatch[1].trim(),
      raw: line,
    };
  }

  // @server: task_done
  const taskDoneMatch = trimmed.match(TASK_DONE_REGEX);
  if (taskDoneMatch) {
    return {
      type: "task_done",
      content: taskDoneMatch[1]?.trim() || "",
      raw: line,
    };
  }

  // @agent_name: message
  const mentionMatch = trimmed.match(MENTION_REGEX);
  if (mentionMatch) {
    return {
      type: "mention",
      target: mentionMatch[1],
      content: mentionMatch[2].trim(),
      raw: line,
    };
  }

  return {
    type: "output",
    content: line,
    raw: line,
  };
}
