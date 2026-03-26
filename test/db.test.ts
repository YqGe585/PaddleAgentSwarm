import { describe, test, expect, beforeEach, afterEach } from "bun:test";
import { initDatabase, closeDatabase, getDb } from "../packages/server/src/control-plane/db";
import * as db from "../packages/server/src/control-plane/db";
import { unlinkSync, existsSync } from "fs";

const TEST_DB = "/tmp/agent-swarm-test.db";

describe("db", () => {
  beforeEach(() => {
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
    initDatabase(TEST_DB);
  });

  afterEach(() => {
    closeDatabase();
    if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  });

  test("creates and retrieves a node", () => {
    const node = db.createNode({
      id: "node-1",
      name: "test-node",
      mode: "docker",
      host: "localhost",
      port: 8080,
      status: "online",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(node.id).toBe("node-1");

    const fetched = db.getNode("node-1");
    expect(fetched).not.toBeNull();
    expect(fetched!.name).toBe("test-node");
  });

  test("lists nodes", () => {
    db.createNode({
      id: "n1", name: "node-1", mode: "docker", host: "h", port: 8080,
      status: "online", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    db.createNode({
      id: "n2", name: "node-2", mode: "docker", host: "h", port: 8080,
      status: "online", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    const nodes = db.listNodes();
    expect(nodes.length).toBe(2);
  });

  test("creates and retrieves an agent", () => {
    // Need a node first
    db.createNode({
      id: "node-1", name: "node", mode: "docker", host: "h", port: 8080,
      status: "online", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });

    const agent = db.createAgent({
      id: "agent-1",
      name: "test-agent",
      node_id: "node-1",
      status: "starting",
      container_id: null,
      image: "test-image",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(agent.id).toBe("agent-1");

    const fetched = db.getAgent("agent-1");
    expect(fetched).not.toBeNull();
    expect(fetched!.name).toBe("test-agent");
    expect(fetched!.status).toBe("starting");
  });

  test("updates agent status", () => {
    db.createNode({
      id: "node-1", name: "node", mode: "docker", host: "h", port: 8080,
      status: "online", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    db.createAgent({
      id: "agent-1", name: "a", node_id: "node-1", status: "starting",
      container_id: null, image: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });

    db.updateAgentStatus("agent-1", "idle");
    const fetched = db.getAgent("agent-1");
    expect(fetched!.status).toBe("idle");
  });

  test("lists agents with filter", () => {
    db.createNode({
      id: "node-1", name: "node", mode: "docker", host: "h", port: 8080,
      status: "online", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    db.createAgent({
      id: "a1", name: "idle-agent", node_id: "node-1", status: "idle",
      container_id: null, image: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    db.createAgent({
      id: "a2", name: "working-agent", node_id: "node-1", status: "working",
      container_id: null, image: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });

    const idle = db.listAgents({ status: "idle" });
    expect(idle.length).toBe(1);
    expect(idle[0].name).toBe("idle-agent");

    const all = db.listAgents();
    expect(all.length).toBe(2);
  });

  test("creates and lists messages", () => {
    db.createNode({
      id: "node-1", name: "node", mode: "docker", host: "h", port: 8080,
      status: "online", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    db.createAgent({
      id: "agent-1", name: "a", node_id: "node-1", status: "idle",
      container_id: null, image: "", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });

    db.createMessage({
      id: "msg-1",
      agent_id: "agent-1",
      direction: "inbound",
      content: "hello",
      msg_type: "user_command",
      from_agent_id: null,
      to_agent_id: "agent-1",
      created_at: new Date().toISOString(),
    });

    const messages = db.listMessages("agent-1");
    expect(messages.length).toBe(1);
    expect(messages[0].content).toBe("hello");
  });
});
