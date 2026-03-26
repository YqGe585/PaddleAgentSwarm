import { useState, useEffect, useRef } from "react";
import type { ServerEvent } from "../lib/types";

export function useAgentOutput(
  agentId: string | undefined,
  subscribe: (listener: (event: ServerEvent) => void) => () => void,
  send: (data: object) => void
) {
  const [chunks, setChunks] = useState<string[]>([]);
  const [agentStatus, setAgentStatus] = useState<string>("unknown");
  const subscribedRef = useRef(false);

  useEffect(() => {
    if (!agentId) return;

    // Subscribe to agent output
    if (!subscribedRef.current) {
      send({ type: "subscribe", agent_id: agentId });
      subscribedRef.current = true;
    }

    const unsub = subscribe((event) => {
      if (event.type === "agent:output" && event.agent_id === agentId) {
        setChunks((prev) => [...prev, event.chunk]);
      }
      if (event.type === "agent:status" && event.agent_id === agentId) {
        setAgentStatus(event.status);
      }
    });

    return () => {
      unsub();
      send({ type: "unsubscribe", agent_id: agentId });
      subscribedRef.current = false;
    };
  }, [agentId, subscribe, send]);

  const clearOutput = () => setChunks([]);

  return { chunks, agentStatus, clearOutput };
}
