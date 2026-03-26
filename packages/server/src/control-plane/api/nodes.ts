import * as db from "../db";
import type { ApiResponse, Node } from "../../shared/types";

export function handleNodesRequest(req: Request, url: URL): Response {
  const path = url.pathname.replace("/api/v1/nodes", "");

  if (req.method === "GET") {
    if (path === "" || path === "/") {
      const nodes = db.listNodes();
      return json<ApiResponse<Node[]>>({ ok: true, data: nodes });
    }
    const id = path.slice(1); // remove leading /
    const node = db.getNode(id);
    if (!node) return json<ApiResponse<never>>({ ok: false, error: "Node not found" }, 404);
    return json<ApiResponse<Node>>({ ok: true, data: node });
  }

  return json<ApiResponse<never>>({ ok: false, error: "Method not allowed" }, 405);
}

function json<T>(data: T, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
