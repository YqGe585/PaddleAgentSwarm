import { useState, useEffect, useCallback } from "react";
import { useWebSocket } from "../hooks/useWebSocket";
import { NodeCard } from "../components/NodeCard";
import { AgentCard } from "../components/AgentCard";
import * as api from "../lib/api";
import type { Agent, Node, ServerEvent } from "../lib/types";

export function FleetOverview() {
  const [nodes, setNodes] = useState<Node[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const { status: wsStatus, subscribe } = useWebSocket();

  const loadData = useCallback(async () => {
    try {
      const [n, a] = await Promise.all([api.listNodes(), api.listAgents()]);
      setNodes(n);
      setAgents(a);
    } catch (err) {
      console.error("Failed to load data:", err);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Listen for status updates
  useEffect(() => {
    return subscribe((event: ServerEvent) => {
      if (event.type === "agent:status") {
        setAgents((prev) =>
          prev.map((a) =>
            a.id === event.agent_id ? { ...a, status: event.status as Agent["status"] } : a
          )
        );
      }
      if (event.type === "node:status") {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === event.node_id ? { ...n, status: event.status as Node["status"] } : n
          )
        );
      }
    });
  }, [subscribe]);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    setCreating(true);
    try {
      const agent = await api.createAgent(newName.trim());
      setAgents((prev) => [agent, ...prev]);
      setNewName("");
      setShowCreateForm(false);
    } catch (err) {
      console.error("Failed to create agent:", err);
      alert("Failed to create agent: " + (err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleDestroy = async (id: string) => {
    if (!confirm("Destroy this agent?")) return;
    try {
      await api.deleteAgent(id);
      setAgents((prev) =>
        prev.map((a) => (a.id === id ? { ...a, status: "stopped" as const } : a))
      );
    } catch (err) {
      console.error("Failed to destroy agent:", err);
    }
  };

  return (
    <div className="space-y-8">
      {/* Connection Status */}
      <div className="flex items-center gap-2 text-xs text-gray-500">
        <span className={`w-2 h-2 rounded-full ${wsStatus === "connected" ? "bg-green-500" : wsStatus === "connecting" ? "bg-yellow-500" : "bg-red-500"}`} />
        WebSocket: {wsStatus}
      </div>

      {/* Nodes */}
      <section>
        <h2 className="text-lg font-semibold text-white mb-4">Nodes</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {nodes.map((node) => (
            <NodeCard key={node.id} node={node} />
          ))}
          {nodes.length === 0 && (
            <p className="text-gray-500 text-sm">No nodes registered</p>
          )}
        </div>
      </section>

      {/* Agents */}
      <section>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-white">Agents</h2>
          <button
            onClick={() => setShowCreateForm(!showCreateForm)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm rounded-lg transition-colors"
          >
            + Create Agent
          </button>
        </div>

        {showCreateForm && (
          <div className="mb-4 p-4 bg-gray-900 border border-gray-800 rounded-lg">
            <div className="flex gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Agent name"
                className="flex-1 px-3 py-2 bg-gray-800 border border-gray-700 rounded text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                autoFocus
              />
              <button
                onClick={handleCreate}
                disabled={creating || !newName.trim()}
                className="px-4 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white text-sm rounded transition-colors"
              >
                {creating ? "Creating..." : "Create"}
              </button>
              <button
                onClick={() => { setShowCreateForm(false); setNewName(""); }}
                className="px-4 py-2 bg-gray-700 hover:bg-gray-600 text-white text-sm rounded transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {agents.map((agent) => (
            <AgentCard key={agent.id} agent={agent} onDestroy={handleDestroy} />
          ))}
          {agents.length === 0 && (
            <p className="text-gray-500 text-sm">No agents created yet</p>
          )}
        </div>
      </section>
    </div>
  );
}
