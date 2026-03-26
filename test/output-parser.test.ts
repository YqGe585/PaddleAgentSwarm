import { describe, test, expect } from "bun:test";
import { parseLine } from "../packages/server/src/agent-wrapper/output-parser";

describe("output-parser", () => {
  test("parses @mention", () => {
    const result = parseLine("@agent-1: hello world");
    expect(result.type).toBe("mention");
    expect(result.target).toBe("agent-1");
    expect(result.content).toBe("hello world");
  });

  test("parses @all broadcast", () => {
    const result = parseLine("@all: status update");
    expect(result.type).toBe("broadcast");
    expect(result.content).toBe("status update");
  });

  test("parses @server: task_done", () => {
    const result = parseLine("@server: task_done completed all tests");
    expect(result.type).toBe("task_done");
    expect(result.content).toBe("completed all tests");
  });

  test("parses @server: task_done without summary", () => {
    const result = parseLine("@server: task_done");
    expect(result.type).toBe("task_done");
    expect(result.content).toBe("");
  });

  test("parses regular output", () => {
    const result = parseLine("This is regular output");
    expect(result.type).toBe("output");
    expect(result.content).toBe("This is regular output");
  });

  test("preserves raw line", () => {
    const raw = "  @agent-1: hello  ";
    const result = parseLine(raw);
    expect(result.raw).toBe(raw);
  });

  test("handles empty line", () => {
    const result = parseLine("");
    expect(result.type).toBe("output");
  });

  test("handles whitespace-only line", () => {
    const result = parseLine("   ");
    expect(result.type).toBe("output");
  });

  test("handles @mention with hyphens and underscores", () => {
    const result = parseLine("@my_agent-2: do the thing");
    expect(result.type).toBe("mention");
    expect(result.target).toBe("my_agent-2");
    expect(result.content).toBe("do the thing");
  });
});
