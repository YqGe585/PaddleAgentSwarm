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
    expect(md).toContain("@agent_name:");
    expect(md).toContain("@all:");
    expect(md).toContain("@server: task_done");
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
});
