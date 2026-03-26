export interface Agent {
  id: string;
  name: string;
  node_id: string;
  status: "starting" | "idle" | "working" | "error" | "stopped";
  container_id: string | null;
  image: string;
  created_at: string;
  updated_at: string;
}

export interface Node {
  id: string;
  name: string;
  mode: string;
  host: string;
  port: number;
  status: "online" | "offline";
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  agent_id: string;
  direction: "inbound" | "outbound";
  content: string;
  msg_type: string;
  from_agent_id: string | null;
  to_agent_id: string | null;
  created_at: string;
}

export interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

// WebSocket events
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

export type ServerEvent = AgentOutputEvent | AgentStatusEvent | NodeStatusEvent;
