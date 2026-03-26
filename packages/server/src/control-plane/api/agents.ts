import * as db from "../db";
import type { WsHub } from "../ws-hub";
import type { NodeRuntime } from "../../node-runtime/runtime";
import type { ApiResponse, Agent, CreateAgentRequest, Message } from "../../shared/types";
import { AGENT_REGISTER_TIMEOUT_MS } from "../../shared/constants";

let wsHub: WsHub;
let nodeRuntime: NodeRuntime;
let localNodeId: string;

export function initAgentsApi(hub: WsHub, runtime: NodeRuntime, nodeId: string) {
  wsHub = hub;
  nodeRuntime = runtime;
  localNodeId = nodeId;
}

export async function handleAgentsRequest(req: Request, url: URL): Promise<Response> {
  const path = url.pathname.replace("/api/v1/agents", "");

  // POST /api/v1/agents
  if (req.method === "POST" && (path === "" || path === "/")) {
    return handleCreateAgent(req);
  }

  // DELETE /api/v1/agents/prune
  if (req.method === "DELETE" && path === "/prune") {
    const removed = db.pruneAgents();
    return json<ApiResponse<{ removed: number }>>({ ok: true, data: { removed } });
  }

  // GET /api/v1/agents
  if (req.method === "GET" && (path === "" || path === "/")) {
    const agents = db.listAgents();
    return json<ApiResponse<Agent[]>>({ ok: true, data: agents });
  }

  // Routes with /:id
  const idMatch = path.match(/^\/([^/]+)$/);
  if (idMatch) {
    const agent = db.getAgent(idMatch[1]);
    if (!agent) return json<ApiResponse<never>>({ ok: false, error: "Agent not found" }, 404);
    if (req.method === "GET") {
      return json<ApiResponse<Agent>>({ ok: true, data: agent });
    }
    if (req.method === "DELETE") {
      return handleDeleteAgent(agent.id);
    }
  }

  // POST /api/v1/agents/:id/message
  const msgMatch = path.match(/^\/([^/]+)\/message$/);
  if (msgMatch && req.method === "POST") {
    const agent = db.getAgent(msgMatch[1]);
    if (!agent) return json<ApiResponse<never>>({ ok: false, error: "Agent not found" }, 404);
    return handleSendMessage(req, agent.id);
  }

  // GET /api/v1/agents/:id/messages
  const msgsMatch = path.match(/^\/([^/]+)\/messages$/);
  if (msgsMatch && req.method === "GET") {
    const agent = db.getAgent(msgsMatch[1]);
    if (!agent) return json<ApiResponse<never>>({ ok: false, error: "Agent not found" }, 404);
    return handleListMessages(agent.id);
  }

  return json<ApiResponse<never>>({ ok: false, error: "Not found" }, 404);
}

async function handleCreateAgent(req: Request): Promise<Response> {
  const body = (await req.json()) as CreateAgentRequest;
  if (!body.name) {
    return json<ApiResponse<never>>({ ok: false, error: "name is required" }, 400);
  }

  const agentId = crypto.randomUUID();
  const now = new Date().toISOString();
  const image = body.image || "";

  const agent: Agent = {
    id: agentId,
    name: body.name,
    node_id: localNodeId,
    status: "starting",
    container_id: null,
    image,
    created_at: now,
    updated_at: now,
  };
  try {
    db.createAgent(agent);
  } catch (err: any) {
    if (err.message?.includes("already exists")) {
      return json<ApiResponse<never>>({ ok: false, error: err.message }, 409);
    }
    throw err;
  }

  // Broadcast starting status
  wsHub.broadcastToDashboards({
    type: "agent:status",
    agent_id: agentId,
    status: "starting",
  });

  // Async: create container
  (async () => {
    try {
      const extraEnv = body.extra_env ? [...body.extra_env] : [];
      if (body.skills && body.skills.length > 0) {
        extraEnv.push(`AGENT_SKILLS=${body.skills.join(",")}`);
      }

      const containerId = await nodeRuntime.createAgent({
        agentId,
        agentName: body.name,
        image: body.image,
        gpuCount: body.gpu_count,
        shmSize: body.shm_size,
        extraVolumes: body.extra_volumes,
        extraEnv: extraEnv.length > 0 ? extraEnv : undefined,
      });
      db.updateAgentContainerId(agentId, containerId);

      // Set timeout for registration
      setTimeout(() => {
        const current = db.getAgent(agentId);
        if (current && current.status === "starting") {
          console.warn(`[Agents] Agent ${agentId} failed to register within timeout`);
          db.updateAgentStatus(agentId, "error");
          wsHub.broadcastToDashboards({
            type: "agent:status",
            agent_id: agentId,
            status: "error",
          });
        }
      }, AGENT_REGISTER_TIMEOUT_MS);
    } catch (err) {
      console.error(`[Agents] Failed to create container for ${agentId}:`, err);
      db.updateAgentStatus(agentId, "error");
      wsHub.broadcastToDashboards({
        type: "agent:status",
        agent_id: agentId,
        status: "error",
      });
    }
  })();

  return json<ApiResponse<Agent>>({ ok: true, data: agent }, 201);
}

async function handleDeleteAgent(id: string): Promise<Response> {
  const agent = db.getAgent(id);
  if (!agent) return json<ApiResponse<never>>({ ok: false, error: "Agent not found" }, 404);

  try {
    await nodeRuntime.destroyAgent(id);
  } catch (err) {
    console.error(`[Agents] Error destroying agent ${id}:`, err);
  }
  db.updateAgentStatus(id, "stopped");
  wsHub.broadcastToDashboards({
    type: "agent:status",
    agent_id: id,
    status: "stopped",
  });

  return json<ApiResponse<{ id: string; status: string }>>({
    ok: true,
    data: { id, status: "stopped" },
  });
}

async function handleSendMessage(req: Request, agentId: string): Promise<Response> {
  const agent = db.getAgent(agentId);
  if (!agent) return json<ApiResponse<never>>({ ok: false, error: "Agent not found" }, 404);

  const body = (await req.json()) as { content: string; from_agent_id?: string };
  if (!body.content) {
    return json<ApiResponse<never>>({ ok: false, error: "content is required" }, 400);
  }

  const msgId = crypto.randomUUID();
  const now = new Date().toISOString();
  const message: Message = {
    id: msgId,
    agent_id: agentId,
    direction: "inbound",
    content: body.content,
    msg_type: "user_command",
    from_agent_id: null,
    to_agent_id: agentId,
    created_at: now,
  };

  let sent: boolean;

  if (body.from_agent_id) {
    const fromAgent = db.getAgent(body.from_agent_id);
    if (fromAgent) {
      message.msg_type = "agent_message";
      message.from_agent_id = fromAgent.id;
      db.createMessage(message);

      sent = wsHub.sendToAgent(agentId, {
        type: "agent_message",
        from_agent_id: fromAgent.id,
        from_agent_name: fromAgent.name,
        content: body.content,
        message_id: msgId,
      });

      wsHub.broadcastToDashboards({
        type: "agent:output",
        agent_id: agentId,
        chunk: `\n[来自 ${fromAgent.name} 的消息]: ${body.content}\n`,
      });
    } else {
      // Unknown sender — fall through to user_command
      db.createMessage(message);
      sent = wsHub.sendToAgent(agentId, {
        type: "user_command",
        content: body.content,
        message_id: msgId,
      });
    }
  } else {
    db.createMessage(message);
    sent = wsHub.sendToAgent(agentId, {
      type: "user_command",
      content: body.content,
      message_id: msgId,
    });
  }

  if (!sent) {
    return json<ApiResponse<never>>({ ok: false, error: "Agent not connected" }, 503);
  }

  return json<ApiResponse<Message>>({ ok: true, data: message }, 201);
}

function handleListMessages(agentId: string): Response {
  const agent = db.getAgent(agentId);
  if (!agent) return json<ApiResponse<never>>({ ok: false, error: "Agent not found" }, 404);

  const messages = db.listMessages(agentId);
  return json<ApiResponse<Message[]>>({ ok: true, data: messages });
}

function json<T>(data: T, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
