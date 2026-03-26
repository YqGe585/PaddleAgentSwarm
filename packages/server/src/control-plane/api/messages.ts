import * as db from "../db";
import type { ApiResponse, Message } from "../../shared/types";

export function handleMessagesRequest(req: Request, url: URL): Response {
  // GET /api/v1/agents/:id/messages is handled by agents.ts
  // This file is for any additional message-related endpoints
  return new Response(JSON.stringify({ ok: false, error: "Not found" }), {
    status: 404,
    headers: { "Content-Type": "application/json" },
  });
}
