// ---- Agent → Server ----
export interface RegisterMessage {
  type: "register";
  agent_id: string;
  agent_name: string;
}

export interface OutputMessage {
  type: "output";
  agent_id: string;
  chunk: string;
}

export interface RouteMessage {
  type: "route";
  agent_id: string;
  target_agent: string; // agent name or id
  content: string;
}

export interface StatusChangeMessage {
  type: "status_change";
  agent_id: string;
  status: "idle" | "working" | "error";
}

export type AgentToServer =
  | RegisterMessage
  | OutputMessage
  | RouteMessage
  | StatusChangeMessage;

// ---- Server → Agent ----
export interface UserCommandMessage {
  type: "user_command";
  content: string;
  message_id: string;
}

export interface AgentMessageMessage {
  type: "agent_message";
  from_agent_id: string;
  from_agent_name: string;
  content: string;
  message_id: string;
}

export interface RawInputToAgentMessage {
  type: "raw_input";
  data: string; // base64-encoded raw bytes, wrapper writes directly to PTY stdin
}

export interface ResizeToAgentMessage {
  type: "resize";
  rows: number;
  cols: number;
}

export type ServerToAgent = UserCommandMessage | AgentMessageMessage | RawInputToAgentMessage | ResizeToAgentMessage;

// ---- Dashboard → Server ----
export interface SubscribeMessage {
  type: "subscribe";
  agent_id: string;
}

export interface UnsubscribeMessage {
  type: "unsubscribe";
  agent_id: string;
}

export interface SendCommandMessage {
  type: "send_command";
  agent_id: string;
  content: string;
}

export interface RawInputFromDashboardMessage {
  type: "raw_input";
  agent_id: string;
  data: string; // base64-encoded raw bytes
}

export interface ResizeFromDashboardMessage {
  type: "resize";
  agent_id: string;
  rows: number;
  cols: number;
}

export type DashboardToServer =
  | SubscribeMessage
  | UnsubscribeMessage
  | SendCommandMessage
  | RawInputFromDashboardMessage
  | ResizeFromDashboardMessage;

// ---- Server → Dashboard ----
export interface AgentOutputEvent {
  type: "agent:output";
  agent_id: string;
  chunk: string;
}

export interface AgentStatusEvent {
  type: "agent:status";
  agent_id: string;
  status: string;
}

export interface NodeStatusEvent {
  type: "node:status";
  node_id: string;
  status: string;
}

export type ServerToDashboard =
  | AgentOutputEvent
  | AgentStatusEvent
  | NodeStatusEvent;

// Type guards
export function isAgentToServer(msg: unknown): msg is AgentToServer {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "type" in msg &&
    typeof (msg as { type: unknown }).type === "string" &&
    ["register", "output", "route", "status_change"].includes(
      (msg as { type: string }).type
    )
  );
}

export function isDashboardToServer(msg: unknown): msg is DashboardToServer {
  return (
    typeof msg === "object" &&
    msg !== null &&
    "type" in msg &&
    typeof (msg as { type: unknown }).type === "string" &&
    ["subscribe", "unsubscribe", "send_command", "raw_input", "resize"].includes(
      (msg as { type: string }).type
    )
  );
}
