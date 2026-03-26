// Literal union types
export type AgentStatus = "starting" | "idle" | "working" | "error" | "stopped";
export type NodeMode = "docker";

// --- Node ---
export interface Node {
  id: string;
  name: string;
  mode: NodeMode;
  host: string;
  port: number;
  status: "online" | "offline";
  created_at: string;
  updated_at: string;
}

// --- Agent ---
export interface Agent {
  id: string;
  name: string;
  node_id: string;
  status: AgentStatus;
  container_id: string | null;
  image: string;
  created_at: string;
  updated_at: string;
}

export interface CreateAgentRequest {
  name: string;
  image?: string;
  gpu_count?: number;
  shm_size?: number;
  extra_volumes?: string[];
  extra_env?: string[];
  skills?: string[];
}

// --- Message ---
export interface Message {
  id: string;
  agent_id: string;
  direction: "inbound" | "outbound";
  content: string;
  msg_type: "user_command" | "agent_output" | "agent_message" | "status_change";
  from_agent_id: string | null;
  to_agent_id: string | null;
  created_at: string;
}

// --- API Responses ---
export interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: string;
}
