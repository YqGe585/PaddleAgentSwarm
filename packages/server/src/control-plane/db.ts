import { Database } from "bun:sqlite";
import { DB_PATH } from "../shared/constants";
import type { Node, Agent, Message, AgentStatus } from "../shared/types";

let db: Database;

export function initDatabase(dbPath?: string): Database {
  const path = dbPath || DB_PATH;
  db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  db.exec(`
    CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'docker',
      host TEXT NOT NULL DEFAULT '',
      port INTEGER NOT NULL DEFAULT 8080,
      status TEXT NOT NULL DEFAULT 'online',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      node_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'starting',
      container_id TEXT,
      image TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (node_id) REFERENCES nodes(id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      agent_id TEXT NOT NULL,
      direction TEXT NOT NULL,
      content TEXT NOT NULL,
      msg_type TEXT NOT NULL,
      from_agent_id TEXT,
      to_agent_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (agent_id) REFERENCES agents(id)
    );

    CREATE INDEX IF NOT EXISTS idx_agents_node_id ON agents(node_id);
    CREATE INDEX IF NOT EXISTS idx_agents_status ON agents(status);
    CREATE INDEX IF NOT EXISTS idx_messages_agent_id ON messages(agent_id);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_name_active
    ON agents(name) WHERE status NOT IN ('stopped', 'error');
  `);

  return db;
}

export function getDb(): Database {
  if (!db) throw new Error("Database not initialized. Call initDatabase() first.");
  return db;
}

export function closeDatabase(): void {
  if (db) db.close();
}

// ---- Node CRUD ----

export function createNode(node: Node): Node {
  // Check if a node with the same name+host+port already exists (server restart)
  const existing = getDb()
    .prepare("SELECT id FROM nodes WHERE name = ? AND host = ? AND port = ?")
    .get(node.name, node.host, node.port) as { id: string } | null;

  if (existing) {
    // Reuse existing node: update status and timestamp
    getDb()
      .prepare("UPDATE nodes SET status = ?, updated_at = ? WHERE id = ?")
      .run(node.status, node.updated_at, existing.id);
    node.id = existing.id;
  } else {
    const stmt = getDb().prepare(
      `INSERT INTO nodes (id, name, mode, host, port, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    stmt.run(node.id, node.name, node.mode, node.host, node.port, node.status, node.created_at, node.updated_at);
  }
  return node;
}

export function getNode(id: string): Node | null {
  const exact = getDb().prepare("SELECT * FROM nodes WHERE id = ?").get(id) as Node | null;
  if (exact) return exact;
  const prefix = getDb()
    .prepare("SELECT * FROM nodes WHERE id LIKE ? || '%'")
    .all(id) as Node[];
  if (prefix.length === 1) return prefix[0];
  return null;
}

export function listNodes(): Node[] {
  return getDb().prepare("SELECT * FROM nodes ORDER BY created_at DESC").all() as Node[];
}

export function updateNodeStatus(id: string, status: string): void {
  getDb()
    .prepare("UPDATE nodes SET status = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status, id);
}

// ---- Agent CRUD ----

export function createAgent(agent: Agent): Agent {
  // Check for active agent with the same name
  const existing = getDb()
    .prepare("SELECT id FROM agents WHERE name = ? AND status NOT IN ('stopped', 'error')")
    .get(agent.name) as { id: string } | null;
  if (existing) {
    throw new Error(`Agent with name "${agent.name}" already exists (id: ${existing.id})`);
  }

  const stmt = getDb().prepare(
    `INSERT INTO agents (id, name, node_id, status, container_id, image, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(
    agent.id,
    agent.name,
    agent.node_id,
    agent.status,
    agent.container_id,
    agent.image,
    agent.created_at,
    agent.updated_at
  );
  return agent;
}

export function getAgent(idOrName: string): Agent | null {
  // 1. Exact match by ID
  const exact = getDb().prepare("SELECT * FROM agents WHERE id = ?").get(idOrName) as Agent | null;
  if (exact) return exact;
  // 2. Exact match by name
  const byName = getDb().prepare("SELECT * FROM agents WHERE name = ?").get(idOrName) as Agent | null;
  if (byName) return byName;
  // 3. ID prefix match
  const prefix = getDb()
    .prepare("SELECT * FROM agents WHERE id LIKE ? || '%'")
    .all(idOrName) as Agent[];
  if (prefix.length === 1) return prefix[0];
  return null;
}

export function listAgents(filter?: { status?: AgentStatus; node_id?: string }): Agent[] {
  let sql = "SELECT * FROM agents";
  const conditions: string[] = [];
  const params: string[] = [];

  if (filter?.status) {
    conditions.push("status = ?");
    params.push(filter.status);
  }
  if (filter?.node_id) {
    conditions.push("node_id = ?");
    params.push(filter.node_id);
  }
  if (conditions.length > 0) {
    sql += " WHERE " + conditions.join(" AND ");
  }
  sql += " ORDER BY created_at DESC";

  return getDb().prepare(sql).all(...params) as Agent[];
}

export function updateAgentStatus(id: string, status: AgentStatus): void {
  getDb()
    .prepare("UPDATE agents SET status = ?, updated_at = datetime('now') WHERE id = ?")
    .run(status, id);
}

export function updateAgentContainerId(id: string, containerId: string): void {
  getDb()
    .prepare("UPDATE agents SET container_id = ?, updated_at = datetime('now') WHERE id = ?")
    .run(containerId, id);
}

export function pruneAgents(): number {
  // Delete messages belonging to stopped/error agents first (FK constraint)
  getDb().exec(
    `DELETE FROM messages WHERE agent_id IN (SELECT id FROM agents WHERE status IN ('stopped', 'error'))`
  );
  const result = getDb()
    .prepare("DELETE FROM agents WHERE status IN ('stopped', 'error')")
    .run();
  return result.changes;
}

// ---- Message CRUD ----

export function createMessage(msg: Message): Message {
  const stmt = getDb().prepare(
    `INSERT INTO messages (id, agent_id, direction, content, msg_type, from_agent_id, to_agent_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  stmt.run(
    msg.id,
    msg.agent_id,
    msg.direction,
    msg.content,
    msg.msg_type,
    msg.from_agent_id,
    msg.to_agent_id,
    msg.created_at
  );
  return msg;
}

export function listMessages(agentId: string, limit = 100): Message[] {
  return getDb()
    .prepare("SELECT * FROM messages WHERE agent_id = ? ORDER BY created_at DESC LIMIT ?")
    .all(agentId, limit) as Message[];
}
