/**
 * Resolve the server URL from: --server flag > SWARM_SERVER env > default.
 * Provides HTTP and WS URL variants.
 */

const DEFAULT_SERVER = "http://localhost:8081";

export interface ServerConfig {
  httpUrl: string;
  wsUrl: string;
}

export function resolveServer(flagValue?: string): ServerConfig {
  const raw = flagValue || process.env.SWARM_SERVER || DEFAULT_SERVER;
  const httpUrl = raw.replace(/\/+$/, "");
  const wsUrl = httpUrl.replace(/^http/, "ws");
  return { httpUrl, wsUrl };
}
