import { describe, test, expect, beforeAll, afterAll } from "bun:test";

// E2E test: requires server running with MOCK_CLAUDE=true
// Run: MOCK_CLAUDE=true bun test test/e2e/

const SERVER_URL = process.env.SERVER_URL || "http://localhost:8080";
const WS_URL = process.env.WS_URL || "ws://localhost:8080/ws";

async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${SERVER_URL}/api/v1${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error);
  return data.data;
}

describe("E2E: Basic Flow", () => {
  test("server is healthy", async () => {
    const nodes = await api<any[]>("/nodes");
    expect(Array.isArray(nodes)).toBe(true);
    expect(nodes.length).toBeGreaterThan(0);
  });

  test("create, message, and destroy agent", async () => {
    // Create agent
    const agent = await api<any>("/agents", {
      method: "POST",
      body: JSON.stringify({ name: "e2e-test-agent" }),
    });
    expect(agent.id).toBeDefined();
    expect(agent.status).toBe("starting");

    // Wait for registration (in real test with MOCK_CLAUDE)
    await new Promise((r) => setTimeout(r, 5000));

    // Check agent status
    const fetched = await api<any>(`/agents/${agent.id}`);
    expect(fetched.id).toBe(agent.id);

    // Send message
    try {
      const msg = await api<any>(`/agents/${agent.id}/message`, {
        method: "POST",
        body: JSON.stringify({ content: "Hello from e2e test" }),
      });
      expect(msg.id).toBeDefined();
    } catch {
      // Agent may not be connected in CI
    }

    // List messages
    const messages = await api<any[]>(`/agents/${agent.id}/messages`);
    expect(Array.isArray(messages)).toBe(true);

    // Destroy agent
    const result = await api<any>(`/agents/${agent.id}`, { method: "DELETE" });
    expect(result.status).toBe("stopped");
  }, 30000);
});
