import { writeFileSync, chmodSync } from "fs";
import { ClaudeProcess } from "./claude-process";
import { writeClaudeMd } from "./claude-md";
import { copySkillsToWorkspace } from "./skills";
import type {
  AgentToServer,
  ServerToAgent,
} from "../shared/protocol";

export async function startAgentWrapper(): Promise<void> {
  const agentId = process.env.AGENT_ID;
  const serverUrl = process.env.SERVER_URL;
  const agentName = process.env.AGENT_NAME || "agent";
  const mockClaude = process.env.MOCK_CLAUDE === "true";

  if (!agentId || !serverUrl) {
    console.error("[Wrapper] AGENT_ID and SERVER_URL must be set");
    process.exit(1);
  }

  console.log(`[Wrapper] Starting agent ${agentName} (${agentId})`);
  console.log(`[Wrapper] Server URL: ${serverUrl}`);

  // Write CLAUDE.md
  writeClaudeMd({ agentName, agentId });

  // Copy user skills to workspace
  copySkillsToWorkspace();

  // Create /usr/local/bin/swarm wrapper so Claude can run `swarm` commands
  const swarmScript = `#!/bin/bash
exec /root/.bun/bin/bun run /opt/agent-swarm/packages/cli/src/main.ts "$@"
`;
  writeFileSync("/usr/local/bin/swarm", swarmScript);
  chmodSync("/usr/local/bin/swarm", 0o755);

  // Connect WebSocket to server via /ws/agent?agent_id=xxx
  const wsUrl = `${serverUrl}?agent_id=${encodeURIComponent(agentId)}`;
  let ws: WebSocket;
  let reconnectAttempts = 0;
  const maxReconnectAttempts = 10;

  function connect(): Promise<WebSocket> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl);

      socket.onopen = () => {
        console.log("[Wrapper] Connected to server");
        reconnectAttempts = 0;

        // Send register message
        const registerMsg: AgentToServer = {
          type: "register",
          agent_id: agentId!,
          agent_name: agentName,
        };
        socket.send(JSON.stringify(registerMsg));
        resolve(socket);
      };

      socket.onclose = () => {
        console.log("[Wrapper] Disconnected from server");
        if (reconnectAttempts < maxReconnectAttempts) {
          const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 30000);
          reconnectAttempts++;
          console.log(`[Wrapper] Reconnecting in ${delay}ms (attempt ${reconnectAttempts})`);
          setTimeout(() => {
            connect().then((s) => { ws = s; setupWsHandlers(s); });
          }, delay);
        }
      };

      socket.onerror = (err) => {
        console.error("[Wrapper] WebSocket error:", err);
        if (reconnectAttempts === 0) reject(err);
      };
    });
  }

  // Start Claude process
  const claude = new ClaudeProcess({ mockClaude });

  function setupWsHandlers(socket: WebSocket) {
    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data as string) as ServerToAgent;
        handleServerMessage(msg, claude, socket, agentId!);
      } catch (err) {
        console.error("[Wrapper] Failed to parse server message:", err);
      }
    };
  }

  // Connect to server
  ws = await connect();
  setupWsHandlers(ws);

  // Set up Claude process handlers
  claude.setOutputHandler((chunk) => {
    if (ws.readyState === WebSocket.OPEN) {
      const msg: AgentToServer = {
        type: "output",
        agent_id: agentId!,
        chunk,
      };
      ws.send(JSON.stringify(msg));
    }
  });

  claude.setStatusHandler((status) => {
    if (ws.readyState === WebSocket.OPEN) {
      const msg: AgentToServer = {
        type: "status_change",
        agent_id: agentId!,
        status,
      };
      ws.send(JSON.stringify(msg));
    }
  });

  // Start Claude process
  await claude.start();

  // Handle shutdown
  const shutdown = async () => {
    console.log("[Wrapper] Shutting down...");
    await claude.stop();
    ws.close();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

function handleServerMessage(
  msg: ServerToAgent,
  claude: ClaudeProcess,
  ws: WebSocket,
  agentId: string
): void {
  switch (msg.type) {
    case "user_command":
      console.log(`[Wrapper] Received command: ${msg.content.slice(0, 80)}...`);
      claude.sendCommand(msg.content);
      break;
    case "agent_message":
      console.log(`[Wrapper] Message from ${msg.from_agent_name}: ${msg.content.slice(0, 80)}...`);
      const formatted = `[来自 ${msg.from_agent_name} 的消息]: ${msg.content}`;
      claude.sendCommand(formatted);
      break;
    case "raw_input":
      claude.writeRaw(msg.data);
      break;
    case "resize":
      claude.resize(msg.rows, msg.cols);
      break;
  }
}
