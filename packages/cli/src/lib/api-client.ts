import type {
  Node,
  Agent,
  Message,
  ApiResponse,
  CreateAgentRequest,
} from "@agent-swarm/server/src/shared/types.js";

export class ApiClient {
  constructor(private baseUrl: string) {}

  private async request<T>(path: string, options?: RequestInit): Promise<T> {
    const url = `${this.baseUrl}/api/v1${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { "Content-Type": "application/json" },
        ...options,
      });
    } catch (err: any) {
      if (err?.code === "ConnectionRefused" || err?.message?.includes("Unable to connect")) {
        console.error(`Error: Cannot connect to server at ${this.baseUrl}`);
        console.error("Is the server running? Use --server <url> or set SWARM_SERVER env.");
        process.exit(1);
      }
      throw err;
    }

    if (!res.ok && res.status >= 500) {
      throw new Error(`Server error: ${res.status} ${res.statusText}`);
    }

    const data = (await res.json()) as ApiResponse<T>;
    if (!data.ok) {
      throw new Error(data.error || "Unknown error");
    }
    return data.data!;
  }

  // --- Nodes ---

  async listNodes(): Promise<Node[]> {
    return this.request<Node[]>("/nodes");
  }

  async getNode(id: string): Promise<Node> {
    return this.request<Node>(`/nodes/${id}`);
  }

  // --- Agents ---

  async listAgents(): Promise<Agent[]> {
    return this.request<Agent[]>("/agents");
  }

  async getAgent(id: string): Promise<Agent> {
    return this.request<Agent>(`/agents/${id}`);
  }

  async createAgent(req: CreateAgentRequest): Promise<Agent> {
    return this.request<Agent>("/agents", {
      method: "POST",
      body: JSON.stringify(req),
    });
  }

  async deleteAgent(id: string): Promise<void> {
    await this.request<unknown>(`/agents/${id}`, { method: "DELETE" });
  }

  // --- Messages ---

  async sendMessage(agentId: string, content: string, fromAgentId?: string): Promise<Message> {
    const body: Record<string, string> = { content };
    if (fromAgentId) body.from_agent_id = fromAgentId;
    return this.request<Message>(`/agents/${agentId}/message`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  async listMessages(agentId: string): Promise<Message[]> {
    return this.request<Message[]>(`/agents/${agentId}/messages`);
  }

  async pruneAgents(): Promise<{ removed: number }> {
    return this.request<{ removed: number }>("/agents/prune", {
      method: "DELETE",
    });
  }
}
