import type { ServerWebSocket } from "bun";
import type {
  AgentToServer,
  DashboardToServer,
  ServerToDashboard,
  ServerToAgent,
} from "../shared/protocol";

interface ConnectionMeta {
  type: "dashboard" | "agent";
  id: string;
}

export type WsData = ConnectionMeta;

export class WsHub {
  // ws → meta
  private connections = new Map<ServerWebSocket<WsData>, ConnectionMeta>();
  // agentId → ws
  private agentSockets = new Map<string, ServerWebSocket<WsData>>();
  // dashboardId → ws
  private dashboardSockets = new Map<string, ServerWebSocket<WsData>>();
  // dashboardId → Set<agentId> subscriptions
  private dashboardSubscriptions = new Map<string, Set<string>>();
  // agentId → scrollback output chunks (ring buffer, max ~1MB total)
  private agentOutputBuffers = new Map<string, string[]>();
  private agentOutputBufferSizes = new Map<string, number>(); // track total byte size
  private static readonly MAX_BUFFER_BYTES = 1024 * 1024; // 1MB

  private onAgentMessage?: (ws: ServerWebSocket<WsData>, msg: AgentToServer) => void;
  private onDashboardMessage?: (ws: ServerWebSocket<WsData>, msg: DashboardToServer) => void;

  private onAgentDisconnect?: (agentId: string) => void;

  setAgentMessageHandler(handler: (ws: ServerWebSocket<WsData>, msg: AgentToServer) => void) {
    this.onAgentMessage = handler;
  }

  setDashboardMessageHandler(handler: (ws: ServerWebSocket<WsData>, msg: DashboardToServer) => void) {
    this.onDashboardMessage = handler;
  }

  setAgentDisconnectHandler(handler: (agentId: string) => void) {
    this.onAgentDisconnect = handler;
  }

  // --- Agent connections: /ws/agent?agent_id=xxx ---

  handleAgentOpen(ws: ServerWebSocket<WsData>): void {
    const agentId = ws.data.id;
    this.connections.set(ws, ws.data);
    this.agentSockets.set(agentId, ws);
    console.log(`[WsHub] Agent connected: ${agentId}`);
  }

  // --- Dashboard connections: /ws/dashboard ---

  handleDashboardOpen(ws: ServerWebSocket<WsData>): void {
    const dashId = ws.data.id;
    this.connections.set(ws, ws.data);
    this.dashboardSockets.set(dashId, ws);
    this.dashboardSubscriptions.set(dashId, new Set());
    console.log(`[WsHub] Dashboard connected: ${dashId}`);
    ws.send(JSON.stringify({ type: "connected", dashboard_id: dashId }));
  }

  // --- Common ---

  handleClose(ws: ServerWebSocket<WsData>): void {
    const meta = this.connections.get(ws);
    if (!meta) return;

    if (meta.type === "agent") {
      this.agentSockets.delete(meta.id);
      this.agentOutputBuffers.delete(meta.id);
      this.agentOutputBufferSizes.delete(meta.id);
      console.log(`[WsHub] Agent disconnected: ${meta.id}`);
      this.onAgentDisconnect?.(meta.id);
    } else {
      this.dashboardSockets.delete(meta.id);
      this.dashboardSubscriptions.delete(meta.id);
      console.log(`[WsHub] Dashboard disconnected: ${meta.id}`);
    }
    this.connections.delete(ws);
  }

  handleMessage(ws: ServerWebSocket<WsData>, raw: string | Buffer): void {
    try {
      const msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
      const meta = this.connections.get(ws);
      if (!meta) return;

      if (meta.type === "agent") {
        this.onAgentMessage?.(ws, msg);
      } else {
        this.onDashboardMessage?.(ws, msg);
      }
    } catch (err) {
      console.error("[WsHub] Failed to parse message:", err);
    }
  }

  // --- Subscriptions ---

  subscribeDashboard(dashboardId: string, agentId: string): void {
    const subs = this.dashboardSubscriptions.get(dashboardId);
    if (subs) subs.add(agentId);

    // Replay scrollback buffer to this dashboard
    const buffer = this.agentOutputBuffers.get(agentId);
    const ws = this.dashboardSockets.get(dashboardId);
    if (buffer && ws) {
      for (const chunk of buffer) {
        ws.send(
          JSON.stringify({
            type: "agent:output",
            agent_id: agentId,
            chunk,
          })
        );
      }
    }
  }

  unsubscribeDashboard(dashboardId: string, agentId: string): void {
    const subs = this.dashboardSubscriptions.get(dashboardId);
    if (subs) subs.delete(agentId);
  }

  // --- Send ---

  sendToAgent(agentId: string, message: ServerToAgent): boolean {
    const ws = this.agentSockets.get(agentId);
    if (!ws) return false;
    ws.send(JSON.stringify(message));
    return true;
  }

  broadcastToDashboards(event: ServerToDashboard): void {
    const data = JSON.stringify(event);
    for (const ws of this.dashboardSockets.values()) {
      ws.send(data);
    }
  }

  broadcastAgentOutput(agentId: string, chunk: string): void {
    // Append to scrollback buffer
    let buffer = this.agentOutputBuffers.get(agentId);
    if (!buffer) {
      buffer = [];
      this.agentOutputBuffers.set(agentId, buffer);
      this.agentOutputBufferSizes.set(agentId, 0);
    }
    buffer.push(chunk);
    let totalSize = (this.agentOutputBufferSizes.get(agentId) || 0) + chunk.length;
    // Evict oldest chunks when over limit
    while (totalSize > WsHub.MAX_BUFFER_BYTES && buffer.length > 1) {
      const removed = buffer.shift()!;
      totalSize -= removed.length;
    }
    this.agentOutputBufferSizes.set(agentId, totalSize);

    const event: ServerToDashboard = {
      type: "agent:output",
      agent_id: agentId,
      chunk,
    };
    const data = JSON.stringify(event);

    for (const [dashId, ws] of this.dashboardSockets) {
      const subs = this.dashboardSubscriptions.get(dashId);
      if (!subs || subs.size === 0 || subs.has(agentId)) {
        ws.send(data);
      }
    }
  }

  // --- Query ---

  isAgentConnected(agentId: string): boolean {
    return this.agentSockets.has(agentId);
  }

  getConnectedAgentIds(): string[] {
    return Array.from(this.agentSockets.keys());
  }
}
