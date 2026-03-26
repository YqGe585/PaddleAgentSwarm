import type { Node } from "../lib/types";

const statusColors: Record<string, string> = {
  online: "bg-green-500",
  offline: "bg-gray-500",
};

export function NodeCard({ node }: { node: Node }) {
  return (
    <div className="bg-gray-900 border border-gray-800 rounded-lg p-4">
      <div className="flex items-center justify-between mb-2">
        <h3 className="font-semibold text-white">{node.name}</h3>
        <span className="flex items-center gap-1.5">
          <span className={`w-2 h-2 rounded-full ${statusColors[node.status] || "bg-gray-500"}`} />
          <span className="text-xs text-gray-400">{node.status}</span>
        </span>
      </div>
      <div className="text-xs text-gray-500 space-y-1">
        <div>Mode: {node.mode}</div>
        <div>Host: {node.host}:{node.port}</div>
      </div>
    </div>
  );
}
