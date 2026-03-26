import type { WsHub } from "./ws-hub";
import * as db from "./db";
import type { Message } from "../shared/types";

export class MessageRouter {
  constructor(private wsHub: WsHub) {}

  routeAgentMessage(fromAgentId: string, targetAgent: string, content: string): boolean {
    // Look up target agent by name or id
    const agents = db.listAgents();
    const target = agents.find(
      (a) => a.id === targetAgent || a.name === targetAgent
    );

    if (!target) {
      console.warn(`[Router] Target agent not found: ${targetAgent}`);
      return false;
    }

    const fromAgent = db.getAgent(fromAgentId);
    if (!fromAgent) {
      console.warn(`[Router] Source agent not found: ${fromAgentId}`);
      return false;
    }

    // Save to messages table
    const msgId = crypto.randomUUID();
    const now = new Date().toISOString();
    const message: Message = {
      id: msgId,
      agent_id: target.id,
      direction: "inbound",
      content,
      msg_type: "agent_message",
      from_agent_id: fromAgentId,
      to_agent_id: target.id,
      created_at: now,
    };
    db.createMessage(message);

    // Forward to target agent via WS
    const sent = this.wsHub.sendToAgent(target.id, {
      type: "agent_message",
      from_agent_id: fromAgentId,
      from_agent_name: fromAgent.name,
      content,
      message_id: msgId,
    });

    if (!sent) {
      console.warn(`[Router] Target agent ${target.name} not connected via WS`);
    }

    // Broadcast to dashboards
    this.wsHub.broadcastToDashboards({
      type: "agent:output",
      agent_id: target.id,
      chunk: `\n[来自 ${fromAgent.name} 的消息]: ${content}\n`,
    });

    return sent;
  }
}
