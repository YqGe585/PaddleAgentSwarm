import type { ReactNode } from "react";
import { Link } from "react-router-dom";

export function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-950 text-gray-100">
      <header className="fixed top-0 left-0 right-0 z-50 bg-gray-900 border-b border-gray-800">
        <div className="max-w-7xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link to="/" className="text-lg font-bold text-white hover:text-blue-400 transition-colors">
            Agent Swarm
          </Link>
          <div className="flex items-center gap-4 text-sm text-gray-400">
            <span>Phase 1</span>
          </div>
        </div>
      </header>
      <main className="pt-14 max-w-7xl mx-auto px-4 py-6">{children}</main>
    </div>
  );
}
