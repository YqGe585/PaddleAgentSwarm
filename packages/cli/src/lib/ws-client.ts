import type {
  DashboardToServer,
  ServerToDashboard,
} from "@agent-swarm/server/src/shared/protocol.js";

type EventListener = (event: ServerToDashboard) => void;

export class WsClient {
  private ws: WebSocket | null = null;
  private listeners = new Set<EventListener>();
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private url: string;
  private onConnected?: () => void;
  private onDisconnected?: () => void;

  constructor(
    wsBaseUrl: string,
    opts?: {
      onConnected?: () => void;
      onDisconnected?: () => void;
    }
  ) {
    this.url = `${wsBaseUrl}/ws/dashboard`;
    this.onConnected = opts?.onConnected;
    this.onDisconnected = opts?.onDisconnected;
  }

  connect(): void {
    if (this.closed) return;

    const ws = new WebSocket(this.url);

    ws.addEventListener("open", () => {
      this.reconnectAttempt = 0;
      this.onConnected?.();
    });

    ws.addEventListener("close", () => {
      this.ws = null;
      this.onDisconnected?.();
      this.scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      ws.close();
    });

    ws.addEventListener("message", (event) => {
      try {
        const data = JSON.parse(String(event.data)) as ServerToDashboard;
        for (const listener of this.listeners) {
          listener(data);
        }
      } catch {
        // ignore malformed messages
      }
    });

    this.ws = ws;
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempt), 30000);
    this.reconnectAttempt++;
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  send(msg: DashboardToServer): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  subscribe(agentId: string): void {
    this.send({ type: "subscribe", agent_id: agentId });
  }

  unsubscribe(agentId: string): void {
    this.send({ type: "unsubscribe", agent_id: agentId });
  }

  sendCommand(agentId: string, content: string): void {
    this.send({ type: "send_command", agent_id: agentId, content });
  }

  sendRawInput(agentId: string, data: string): void {
    this.send({ type: "raw_input", agent_id: agentId, data } as DashboardToServer);
  }

  sendResize(agentId: string, rows: number, cols: number): void {
    this.send({ type: "resize", agent_id: agentId, rows, cols } as DashboardToServer);
  }

  on(listener: EventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  close(): void {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    this.ws?.close();
    this.ws = null;
    this.listeners.clear();
  }
}
