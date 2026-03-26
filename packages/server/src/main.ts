import { parseArgs } from "util";
import { unlinkSync } from "fs";
import { initDatabase, closeDatabase, createNode, createAgent as dbCreateAgent, updateAgentContainerId, getAgent, updateAgentStatus } from "./control-plane/db";
import { WsHub } from "./control-plane/ws-hub";
import { NodeRuntime } from "./node-runtime/runtime";
import { createHttpServer } from "./control-plane/http-server";
import { initAgentsApi } from "./control-plane/api/agents";
import { startAgentWrapper } from "./agent-wrapper/wrapper";
import { DEFAULT_PORT, DEFAULT_AGENT_IMAGE, AGENT_REGISTER_TIMEOUT_MS } from "./shared/constants";
import type { AgentToServer, DashboardToServer } from "./shared/protocol";
import type { Agent } from "./shared/types";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    server: { type: "boolean", default: false },
    "agent-only": { type: "boolean", default: false },
    join: { type: "boolean", default: false },
    port: { type: "string", default: String(DEFAULT_PORT) },
  },
  strict: false,
});

const mode = values.server ? "server" : values["agent-only"] ? "agent-only" : values.join ? "join" : null;

if (!mode) {
  console.log("Usage: bun run main.ts --server | --agent-only | --join");
  console.log("  --server      Start control plane server");
  console.log("  --agent-only  Start as agent wrapper (inside container)");
  console.log("  --join        Join an existing cluster (Phase 2)");
  console.log("  --port PORT   Server port (default: 8080)");
  process.exit(1);
}

if (mode === "join") {
  console.log("Not implemented in Phase 1");
  process.exit(0);
}

if (mode === "agent-only") {
  startAgentWrapper().catch((err) => {
    console.error("Agent wrapper failed:", err);
    process.exit(1);
  });
} else if (mode === "server") {
  startServer().catch((err) => {
    console.error("Server failed:", err);
    process.exit(1);
  });
}

async function startServer() {
  const port = parseInt(values.port as string) || DEFAULT_PORT;
  const devMode = process.env.NODE_ENV !== "production";

  console.log(`[Server] Starting in ${devMode ? "development" : "production"} mode`);

  // 1. Initialize database (fresh on every server start)
  const dbPath = process.env.DATA_DIR
    ? `${process.env.DATA_DIR}/agent-swarm.db`
    : "/tmp/agent-swarm.db";
  // Remove stale DB files so we start clean
  for (const suffix of ["", "-wal", "-shm"]) {
    try { unlinkSync(dbPath + suffix); } catch {}
  }
  initDatabase(dbPath);
  console.log(`[Server] Database initialized at ${dbPath}`);

  // 2. Create WsHub
  const wsHub = new WsHub();

  // 3. Create NodeRuntime
  const nodeRuntime = new NodeRuntime(port);
  try {
    await nodeRuntime.init();
    console.log("[Server] Docker runtime initialized");
  } catch (err) {
    console.error("[Server] Failed to connect to Docker:", err);
    console.error("[Server] Make sure docker.sock is mounted");
    process.exit(1);
  }

  // 5. Register self as node (idempotent — reuses existing record on restart)
  const nodeId = crypto.randomUUID();
  const hostname = (await getHostname()) || "server-node";
  const node = createNode({
    id: nodeId,
    name: hostname,
    mode: "docker",
    host: "localhost",
    port,
    status: "online",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  });
  console.log(`[Server] Registered node: ${hostname} (${node.id})`);

  // 6. Initialize API handlers
  initAgentsApi(wsHub, nodeRuntime, node.id);

  // 6.5 Auto-create orchestrator agent
  const orchestratorId = crypto.randomUUID();
  const orchestratorNow = new Date().toISOString();
  const orchestratorAgent: Agent = {
    id: orchestratorId,
    name: "orchestrator",
    node_id: node.id,
    status: "starting",
    container_id: null,
    image: DEFAULT_AGENT_IMAGE,
    created_at: orchestratorNow,
    updated_at: orchestratorNow,
  };
  dbCreateAgent(orchestratorAgent);
  console.log(`[Server] Auto-creating orchestrator agent (${orchestratorId})`);

  (async () => {
    try {
      const containerId = await nodeRuntime.createAgent({
        agentId: orchestratorId,
        agentName: "orchestrator",
        image: DEFAULT_AGENT_IMAGE,
      });
      updateAgentContainerId(orchestratorId, containerId);

      setTimeout(() => {
        const current = getAgent(orchestratorId);
        if (current && current.status === "starting") {
          console.warn(`[Server] Orchestrator agent failed to register within timeout`);
          updateAgentStatus(orchestratorId, "error");
          wsHub.broadcastToDashboards({
            type: "agent:status",
            agent_id: orchestratorId,
            status: "error",
          });
        }
      }, AGENT_REGISTER_TIMEOUT_MS);
    } catch (err) {
      console.error(`[Server] Failed to create orchestrator container:`, err);
      updateAgentStatus(orchestratorId, "error");
    }
  })();

  // 7. Set up WS message handlers
  wsHub.setAgentMessageHandler((ws, msg: AgentToServer) => {
    switch (msg.type) {
      case "register":
        console.log(`[Server] Agent registered: ${msg.agent_id}`);
        updateAgentStatus(msg.agent_id, "idle");
        wsHub.broadcastToDashboards({
          type: "agent:status",
          agent_id: msg.agent_id,
          status: "idle",
        });
        break;
      case "output":
        wsHub.broadcastAgentOutput(msg.agent_id, msg.chunk);
        break;
      case "status_change":
        updateAgentStatus(msg.agent_id, msg.status);
        wsHub.broadcastToDashboards({
          type: "agent:status",
          agent_id: msg.agent_id,
          status: msg.status,
        });
        break;
    }
  });

  wsHub.setAgentDisconnectHandler((agentId) => {
    console.log(`[Server] Agent disconnected: ${agentId}`);
    updateAgentStatus(agentId, "stopped");
    wsHub.broadcastToDashboards({
      type: "agent:status",
      agent_id: agentId,
      status: "stopped",
    });
  });

  wsHub.setDashboardMessageHandler((ws, msg: DashboardToServer) => {
    switch (msg.type) {
      case "subscribe":
        wsHub.subscribeDashboard(ws.data.id, msg.agent_id);
        break;
      case "unsubscribe":
        wsHub.unsubscribeDashboard(ws.data.id, msg.agent_id);
        break;
      case "send_command": {
        // Forward command to agent
        const msgId = crypto.randomUUID();
        const sent = wsHub.sendToAgent(msg.agent_id, {
          type: "user_command",
          content: msg.content,
          message_id: msgId,
        });
        if (!sent) {
          ws.send(JSON.stringify({
            type: "error",
            message: `Agent ${msg.agent_id} not connected`,
          }));
        }
        break;
      }
      case "raw_input": {
        // Relay raw terminal input to agent (base64 bytes, direct PTY write)
        const sent = wsHub.sendToAgent(msg.agent_id, {
          type: "raw_input",
          data: msg.data,
        });
        if (!sent) {
          ws.send(JSON.stringify({
            type: "error",
            message: `Agent ${msg.agent_id} not connected`,
          }));
        }
        break;
      }
      case "resize": {
        // Relay terminal resize to agent
        wsHub.sendToAgent(msg.agent_id, {
          type: "resize",
          rows: msg.rows,
          cols: msg.cols,
        });
        break;
      }
    }
  });

  // 8. Start HTTP server
  const server = createHttpServer({ port, wsHub, devMode });

  // 9. Graceful shutdown
  let shutdownInProgress = false;
  const shutdown = async () => {
    if (shutdownInProgress) return;
    shutdownInProgress = true;
    console.log("\n[Server] Shutting down...");
    // Stop accepting new connections
    server.stop();
    // Destroy all agent containers (map + orphan sweep)
    await nodeRuntime.destroyAllAgents();
    // Close database
    closeDatabase();
    console.log("[Server] Shutdown complete");
    process.exit(0);
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  console.log(`[Server] Ready at http://0.0.0.0:${port}`);
}

async function getHostname(): Promise<string> {
  try {
    const proc = Bun.spawn(["hostname"], { stdout: "pipe" });
    const text = await new Response(proc.stdout).text();
    return text.trim();
  } catch {
    return "server-node";
  }
}
