import { Link } from "react-router-dom";
import type { Agent } from "../lib/types";

const statusColors: Record<string, string> = {
  starting: "bg-yellow-500",
  idle: "bg-green-500",
  working: "bg-blue-500",
  error: "bg-red-500",
  stopped: "bg-gray-500",
};

const statusLabels: Record<string, string> = {
  starting: "Starting",
  idle: "Idle",
  working: "Working",
  error: "Error",
  stopped: "Stopped",
};

interface AgentCardProps {
  agent: Agent;
  onDestroy: (id: string) => void;
}

export function AgentCard({ agent, onDestroy }: AgentCardProps) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-lg p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="font-semibold text-white">{agent.name}</h3>
        <span className="flex items-center gap-1.5">
          <span className={`w-2 h-2 rounded-full ${statusColors[agent.status] || "bg-gray-500"} ${agent.status === "working" ? "animate-pulse" : ""}`} />
          <span className="text-xs text-gray-400">{statusLabels[agent.status] || agent.status}</span>
        </span>
      </div>
      <div className="text-xs text-gray-500 mb-3 space-y-1">
        <div>ID: {agent.id.slice(0, 8)}...</div>
        {agent.container_id && <div>Container: {agent.container_id.slice(0, 12)}...</div>}
      </div>
      <div className="flex gap-2">
        {agent.status !== "stopped" && (
          <Link
            to={`/agents/${agent.id}`}
            className="px-3 py-1.5 text-xs bg-blue-600 hover:bg-blue-700 text-white rounded transition-colors"
          >
            Open
          </Link>
        )}
        {agent.status !== "stopped" && (
          <button
            onClick={() => onDestroy(agent.id)}
            className="px-3 py-1.5 text-xs bg-red-600/20 hover:bg-red-600/40 text-red-400 rounded transition-colors"
          >
            Destroy
          </button>
        )}
      </div>
    </div>
  );
}
