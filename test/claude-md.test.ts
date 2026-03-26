import { describe, test, expect } from "bun:test";
import { generateClaudeMd } from "../packages/server/src/agent-wrapper/claude-md";

describe("claude-md", () => {
  test("generates markdown with agent identity", () => {
    const md = generateClaudeMd({
      agentName: "test-agent",
      agentId: "abc-123",
    });
    expect(md).toContain("test-agent");
    expect(md).toContain("abc-123");
    expect(md).toContain("swarm agents send");
    expect(md).toContain("swarm agents list");
    expect(md).toContain("$AGENT_NAME");
    expect(md).not.toContain("$AGENT_ID");
  });

  test("includes teammates when provided", () => {
    const md = generateClaudeMd({
      agentName: "agent-1",
      agentId: "id-1",
      teammates: [
        { name: "agent-2", description: "Backend developer" },
        { name: "agent-3" },
      ],
    });
    expect(md).toContain("agent-2");
    expect(md).toContain("Backend developer");
    expect(md).toContain("agent-3");
    expect(md).toContain("Known Teammates");
  });

  test("omits teammates section when empty", () => {
    const md = generateClaudeMd({
      agentName: "solo-agent",
      agentId: "id-solo",
    });
    expect(md).not.toContain("Known Teammates");
  });

  test("orchestrator uses dedicated CLAUDE.md", () => {
    const md = generateClaudeMd({
      agentName: "orchestrator",
      agentId: "orch-001",
    });
    expect(md).toContain("task orchestrator");
    expect(md).toContain("do NOT write");
    expect(md).toContain("orchestrator");
    expect(md).toContain("orch-001");
    expect(md).toContain("Agent Management");
    expect(md).toContain("swarm agents create");
    expect(md).toContain("绝对不要");
    // Should NOT contain worker-specific content
    expect(md).not.toContain("AI programming agent");
    expect(md).not.toContain("Work within the /workspace directory");
  });

  test("non-orchestrator agent still gets worker CLAUDE.md", () => {
    const md = generateClaudeMd({
      agentName: "builder",
      agentId: "builder-001",
    });
    expect(md).toContain("AI programming agent");
    expect(md).toContain("Work within the /workspace directory");
    expect(md).not.toContain("task orchestrator");
    expect(md).not.toContain("Agent Management");
  });
});
