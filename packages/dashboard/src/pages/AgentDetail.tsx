import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import { useWebSocket } from "../hooks/useWebSocket";
import { useAgentOutput } from "../hooks/useAgentOutput";
import { Terminal } from "../components/Terminal";
import { CommandInput } from "../components/CommandInput";
import * as api from "../lib/api";
import type { Agent } from "../lib/types";

export function AgentDetail() {
  const { id } = useParams<{ id: string }>();
  const [agent, setAgent] = useState<Agent | null>(null);
  const [loading, setLoading] = useState(true);
  const { status: wsStatus, subscribe, send } = useWebSocket();
  const { chunks, agentStatus } = useAgentOutput(id, subscribe, send);

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    api.getAgent(id)
      .then(setAgent)
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [id]);

  // Update agent status from WS
  useEffect(() => {
    if (agent && agentStatus !== "unknown") {
      setAgent((prev) => prev ? { ...prev, status: agentStatus as Agent["status"] } : prev);
    }
  }, [agentStatus]);

  const handleSend = async (command: string) => {
    if (!id) return;
    try {
      await api.sendMessage(id, command);
    } catch (err) {
      console.error("Failed to send command:", err);
    }
  };

  if (loading) {
    return <div className="text-gray-400 text-center py-12">Loading...</div>;
  }

  if (!agent) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-400 mb-4">Agent not found</p>
        <Link to="/" className="text-blue-400 hover:text-blue-300">Back to overview</Link>
      </div>
    );
  }

  const statusColor: Record<string, string> = {
    starting: "text-yellow-400",
    idle: "text-green-400",
    working: "text-blue-400",
    error: "text-red-400",
    stopped: "text-gray-400",
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Link to="/" className="text-gray-500 hover:text-gray-300 transition-colors">
            &larr; Back
          </Link>
          <h1 className="text-xl font-bold text-white">{agent.name}</h1>
          <span className={`text-sm font-medium ${statusColor[agent.status] || "text-gray-400"}`}>
            {agent.status}
          </span>
        </div>
        <div className="flex items-center gap-2 text-xs text-gray-500">
          <span className={`w-2 h-2 rounded-full ${wsStatus === "connected" ? "bg-green-500" : "bg-red-500"}`} />
          WS: {wsStatus}
        </div>
      </div>

      {/* Info sidebar + terminal */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Terminal */}
        <div className="lg:col-span-3 space-y-3">
          <Terminal chunks={chunks} />
          <CommandInput
            onSend={handleSend}
            disabled={agent.status === "stopped" || agent.status === "error"}
          />
        </div>

        {/* Sidebar */}
        <div className="bg-gray-900 border border-gray-800 rounded-lg p-4 space-y-4 text-sm">
          <div>
            <div className="text-gray-500 text-xs uppercase tracking-wider mb-1">Status</div>
            <div className={statusColor[agent.status] || "text-gray-400"}>{agent.status}</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs uppercase tracking-wider mb-1">Agent ID</div>
            <div className="text-gray-300 font-mono text-xs break-all">{agent.id}</div>
          </div>
          {agent.container_id && (
            <div>
              <div className="text-gray-500 text-xs uppercase tracking-wider mb-1">Container</div>
              <div className="text-gray-300 font-mono text-xs">{agent.container_id.slice(0, 12)}</div>
            </div>
          )}
          <div>
            <div className="text-gray-500 text-xs uppercase tracking-wider mb-1">Node</div>
            <div className="text-gray-300 text-xs">{agent.node_id.slice(0, 8)}...</div>
          </div>
          <div>
            <div className="text-gray-500 text-xs uppercase tracking-wider mb-1">Created</div>
            <div className="text-gray-300 text-xs">{new Date(agent.created_at).toLocaleString()}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
