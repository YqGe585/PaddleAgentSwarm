import type { Agent, Node, ApiResponse, Message } from "./types";

const BASE = "/api/v1";

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = (await res.json()) as ApiResponse<T>;
  if (!data.ok) throw new Error(data.error || "Unknown error");
  return data.data!;
}

export async function listNodes(): Promise<Node[]> {
  return request<Node[]>("/nodes");
}

export async function listAgents(): Promise<Agent[]> {
  return request<Agent[]>("/agents");
}

export async function getAgent(id: string): Promise<Agent> {
  return request<Agent>(`/agents/${id}`);
}

export async function createAgent(name: string, options?: {
  image?: string;
  gpu_count?: number;
}): Promise<Agent> {
  return request<Agent>("/agents", {
    method: "POST",
    body: JSON.stringify({ name, ...options }),
  });
}

export async function deleteAgent(id: string): Promise<void> {
  await request<unknown>(`/agents/${id}`, { method: "DELETE" });
}

export async function sendMessage(agentId: string, content: string): Promise<Message> {
  return request<Message>(`/agents/${agentId}/message`, {
    method: "POST",
    body: JSON.stringify({ content }),
  });
}

export async function listMessages(agentId: string): Promise<Message[]> {
  return request<Message[]>(`/agents/${agentId}/messages`);
}
