import { type Server } from "bun";
import { WsHub, type WsData } from "./ws-hub";
import { handleNodesRequest } from "./api/nodes";
import { handleAgentsRequest } from "./api/agents";
import { DEFAULT_PORT } from "../shared/constants";
import { join } from "path";
import { existsSync } from "fs";

interface HttpServerOptions {
  port?: number;
  wsHub: WsHub;
  devMode?: boolean;
}

export function createHttpServer(options: HttpServerOptions): Server<WsData> {
  const { port = DEFAULT_PORT, wsHub, devMode = false } = options;

  // Determine dashboard static files path
  const dashboardDistPaths = [
    join(import.meta.dir, "../../../dashboard/dist"),             // dev mode (relative to control-plane/)
    "/usr/local/share/agent-swarm/dashboard",                    // production
  ];
  const dashboardDir = dashboardDistPaths.find((p) => existsSync(p));

  const server = Bun.serve<WsData>({
    port,
    async fetch(req, server) {
      const url = new URL(req.url);

      // WebSocket upgrade: /ws/agent?agent_id=xxx
      if (url.pathname === "/ws/agent") {
        const agentId = url.searchParams.get("agent_id");
        if (!agentId) {
          return new Response("Missing agent_id query parameter", { status: 400 });
        }
        const upgraded = server.upgrade(req, {
          data: { type: "agent" as const, id: agentId },
        });
        if (!upgraded) {
          return new Response("WebSocket upgrade failed", { status: 400 });
        }
        return undefined;
      }

      // WebSocket upgrade: /ws/dashboard
      if (url.pathname === "/ws/dashboard") {
        const dashId = crypto.randomUUID();
        const upgraded = server.upgrade(req, {
          data: { type: "dashboard" as const, id: dashId },
        });
        if (!upgraded) {
          return new Response("WebSocket upgrade failed", { status: 400 });
        }
        return undefined;
      }

      // CORS for dev mode
      if (devMode && req.method === "OPTIONS") {
        return new Response(null, {
          headers: corsHeaders(),
        });
      }

      // REST API
      if (url.pathname.startsWith("/api/v1/")) {
        let response: Response;

        if (url.pathname.startsWith("/api/v1/nodes")) {
          response = handleNodesRequest(req, url);
        } else if (url.pathname.startsWith("/api/v1/agents")) {
          response = await handleAgentsRequest(req, url);
        } else {
          response = new Response(JSON.stringify({ ok: false, error: "Not found" }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }

        if (devMode) {
          const headers = new Headers(response.headers);
          for (const [k, v] of Object.entries(corsHeaders())) {
            headers.set(k, v);
          }
          return new Response(response.body, {
            status: response.status,
            headers,
          });
        }
        return response;
      }

      // Dashboard static files
      if (dashboardDir) {
        let filePath = join(dashboardDir, url.pathname === "/" ? "index.html" : url.pathname);
        const file = Bun.file(filePath);
        if (await file.exists()) {
          return new Response(file);
        }
        // SPA fallback
        const indexFile = Bun.file(join(dashboardDir, "index.html"));
        if (await indexFile.exists()) {
          return new Response(indexFile);
        }
      }

      return new Response("Not Found", { status: 404 });
    },

    websocket: {
      open(ws) {
        if (ws.data.type === "agent") {
          wsHub.handleAgentOpen(ws);
        } else {
          wsHub.handleDashboardOpen(ws);
        }
      },
      close(ws) {
        wsHub.handleClose(ws);
      },
      message(ws, message) {
        wsHub.handleMessage(ws, message as string);
      },
    },
  });

  console.log(`[HTTP] Server listening on port ${port}`);
  return server;
}

function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}
